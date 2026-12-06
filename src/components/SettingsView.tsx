import { useState } from "react";
import {
  UNBOUND_SHORTCUT,
  parseShortcut,
  type CommandDescriptor,
  type ShortcutConflict,
} from "../core/commandRegistry";
import { validateExcludedFolderInput } from "../core/explorerUtils";
import { CloseIcon } from "./Icons";
import {
  DEFAULT_ZOOM,
  MAX_ZOOM,
  MIN_ZOOM,
  formatZoomPercent,
} from "../core/layoutSettings";
import {
  DEFAULT_VAULT_THEME,
  MAX_EDITOR_FONT_SIZE,
  MIN_EDITOR_FONT_SIZE,
  formatRgbString,
  hexToRgb,
  rgbToHex,
  sanitizeHexColor,
} from "../core/themeEngine";
import { isMacOS, modKeyLabel } from "../lib/platform";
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

type SettingsSection =
  | "appearance"
  | "snippets"
  | "layout"
  | "vault"
  | "keybindings";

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
  getEffectiveShortcut: (commandId: string) => string | null;
  onUpdateVaultTheme: (updater: (prev: VaultTheme) => VaultTheme) => void;
  onUpdateVaultSettings: (next: VaultSettings) => Promise<void>;
  onToggleSidebar: () => void;
  onToggleRightPanel: () => void;
  onSwapSidebars: () => void;
  onResetPanelWidths: () => void;
  onAdjustZoom: (action: "in" | "out" | "reset") => void;
  onReloadSnippets: () => Promise<void>;
  onEmergencyDisableSnippets: () => void;
  onReenableSnippets: () => void;
  onUpdateKeybinding: (commandId: string, shortcut: string | null) => Promise<void>;
}

const MAX_SHORTCUT_CHARS = 64;

const THEME_MODES: { value: ThemeMode; label: string }[] = [
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
  { value: "system", label: "System" },
];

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
  getEffectiveShortcut,
  onUpdateVaultTheme,
  onUpdateVaultSettings,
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
  const [section, setSection] = useState<SettingsSection>("appearance");
  const [editingCommandId, setEditingCommandId] = useState<string | null>(null);
  const [draftShortcut, setDraftShortcut] = useState("");
  const [shortcutError, setShortcutError] = useState<string | null>(null);
  const [reloadingSnippets, setReloadingSnippets] = useState(false);
  const [excludedInput, setExcludedInput] = useState("");
  const [excludedError, setExcludedError] = useState<string | null>(null);

  const mod = modKeyLabel();
  const isMac = isMacOS();
  const disabledSet = new Set(vaultTheme.disabledSnippets);
  const conflictedIds = new Set(
    shortcutConflicts.flatMap((conflict) => conflict.commandIds),
  );
  const currentHex = sanitizeHexColor(vaultTheme.accentColor);
  const currentRgb = hexToRgb(currentHex);

  const updateRgbChannel = (channel: "r" | "g" | "b", value: number) => {
    const nextHex = rgbToHex({ ...currentRgb, [channel]: value });
    onUpdateVaultTheme((prev) => ({ ...prev, accentColor: nextHex }));
  };

  const toggleSnippet = (name: string) => {
    onUpdateVaultTheme((prev) => {
      const nextDisabled = prev.disabledSnippets.includes(name)
        ? prev.disabledSnippets.filter((item) => item !== name)
        : [...prev.disabledSnippets, name].sort();
      return { ...prev, disabledSnippets: nextDisabled };
    });
  };

  const handleReloadSnippets = () => {
    setReloadingSnippets(true);
    void onReloadSnippets().finally(() => {
      setReloadingSnippets(false);
    });
  };

  const startEditKeybinding = (commandId: string) => {
    setEditingCommandId(commandId);
    setDraftShortcut(getEffectiveShortcut(commandId) ?? UNBOUND_SHORTCUT);
    setShortcutError(null);
  };

  const commitKeybinding = (commandId: string) => {
    const trimmed = draftShortcut.trim();
    if (!trimmed) {
      setShortcutError('Enter a shortcut (e.g. "Mod+KeyK") or "none" to unbind.');
      return;
    }
    if (trimmed.length > MAX_SHORTCUT_CHARS) {
      setShortcutError(`Shortcut must be at most ${MAX_SHORTCUT_CHARS} characters.`);
      return;
    }
    if (
      trimmed.toLowerCase() !== UNBOUND_SHORTCUT &&
      parseShortcut(trimmed, isMac) === null
    ) {
      setShortcutError(
        `Invalid shortcut "${trimmed}". Use modifiers + key code (e.g. Mod+Shift+KeyP).`,
      );
      return;
    }
    setShortcutError(null);
    setEditingCommandId(null);
    void onUpdateKeybinding(commandId, trimmed);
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
    void onUpdateVaultSettings({
      ...vaultSettings,
      excludedFolders: [...vaultSettings.excludedFolders, result.value],
    });
  };

  const handleRemoveExcludedFolder = (folder: string) => {
    setExcludedError(null);
    void onUpdateVaultSettings({
      ...vaultSettings,
      excludedFolders: vaultSettings.excludedFolders.filter(
        (item) => item !== folder,
      ),
    });
  };

  return (
    <div className="settings-view">
      <nav className="settings-nav" aria-label="Settings categories">
        <div className="settings-nav-heading">Settings</div>
        <button
          type="button"
          className={`settings-nav-item${section === "appearance" ? " is-active" : ""}`}
          onClick={() => setSection("appearance")}
        >
          <span>Appearance</span>
        </button>
        <button
          type="button"
          className={`settings-nav-item${section === "snippets" ? " is-active" : ""}`}
          onClick={() => setSection("snippets")}
        >
          <span>CSS Snippets</span>
          {snippetsEmergencyDisabled && (
            <span className="settings-nav-badge">Off</span>
          )}
        </button>
        <button
          type="button"
          className={`settings-nav-item${section === "layout" ? " is-active" : ""}`}
          onClick={() => setSection("layout")}
        >
          <span>Layout &amp; Window</span>
        </button>
        <button
          type="button"
          className={`settings-nav-item${section === "vault" ? " is-active" : ""}`}
          onClick={() => setSection("vault")}
        >
          <span>Vault</span>
        </button>
        <button
          type="button"
          className={`settings-nav-item${section === "keybindings" ? " is-active" : ""}`}
          onClick={() => setSection("keybindings")}
        >
          <span>Keybindings</span>
          {shortcutConflicts.length > 0 && (
            <span className="settings-nav-badge">{shortcutConflicts.length}</span>
          )}
        </button>
      </nav>

      <div className="settings-content">
        {section === "appearance" && (
          <section className="settings-panel" aria-labelledby="settings-appearance-title">
            <header className="settings-panel-header">
              <div>
                <h2 id="settings-appearance-title" className="settings-panel-title">
                  Appearance
                </h2>
                <p className="settings-panel-desc">
                  Per-vault theme, highlight color, and typography saved in <code>.vaultn/theme.json</code>.
                </p>
              </div>
              {vault && (
                <div className="settings-panel-actions">
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      onUpdateVaultTheme((prev) => ({
                        ...DEFAULT_VAULT_THEME,
                        disabledSnippets: prev.disabledSnippets,
                      }))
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
                <div className="settings-row">
                  <div className="settings-row-info">
                    <span className="settings-row-label">Color Mode</span>
                    <span className="settings-row-hint">
                      Switch between dark, light, or your OS preference.
                    </span>
                  </div>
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
                          onUpdateVaultTheme((prev) => ({ ...prev, mode: option.value }))
                        }
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="settings-row">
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
                        onUpdateVaultTheme((prev) => ({
                          ...prev,
                          useCustomAccent: !prev.useCustomAccent,
                        }))
                      }
                    />
                  </div>
                </div>

                {vaultTheme.useCustomAccent && (
                  <div className="settings-row settings-row-rgb">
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
                            onUpdateVaultTheme((prev) => ({
                              ...prev,
                              accentColor: nextHex,
                            }));
                          }}
                        />
                        <code className="settings-rgb-code">
                          {formatRgbString(currentRgb)}
                        </code>
                        <code className="settings-rgb-code">{currentHex}</code>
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

                <div className="settings-row">
                  <div className="settings-row-info">
                    <label htmlFor="editor-font-slider" className="settings-row-label">
                      Editor Font Size
                    </label>
                    <span className="settings-row-hint">
                      Font size for the Markdown editor ({MIN_EDITOR_FONT_SIZE}px to {MAX_EDITOR_FONT_SIZE}px).
                    </span>
                  </div>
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
                        onUpdateVaultTheme((prev) => ({
                          ...prev,
                          editorFontSize: nextSize,
                        }));
                      }}
                    />
                    <span className="settings-value-readout">
                      {vaultTheme.editorFontSize}px
                    </span>
                  </div>
                </div>
              </div>
            )}
          </section>
        )}

        {section === "snippets" && (
          <section className="settings-panel" aria-labelledby="settings-snippets-title">
            <header className="settings-panel-header">
              <div>
                <h2 id="settings-snippets-title" className="settings-panel-title">
                  CSS Snippets
                </h2>
                <p className="settings-panel-desc">
                  Place <code>.css</code> files inside <code>.vaultn/snippets/</code>. Quick disable shortcut: <kbd className="kbd">{mod}+Shift+Alt+C</kbd>.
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
                <span>
                  All CSS snippets are currently disabled.
                </span>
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
          </section>
        )}

        {section === "layout" && (
          <section className="settings-panel" aria-labelledby="settings-layout-title">
            <header className="settings-panel-header">
              <div>
                <h2 id="settings-layout-title" className="settings-panel-title">
                  Layout &amp; Window
                </h2>
                <p className="settings-panel-desc">
                  Global machine-local preferences stored in your app config directory.
                </p>
              </div>
            </header>

            <div className="settings-group">
              <div className="settings-row">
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
                  <button
                    type="button"
                    className="btn"
                    disabled={appSettings.zoomLevel === DEFAULT_ZOOM}
                    onClick={() => onAdjustZoom("reset")}
                  >
                    Reset
                  </button>
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-row-info">
                  <label htmlFor="swap-sidebars-switch" className="settings-row-label">
                    Swap Sidebars
                  </label>
                  <span className="settings-row-hint">
                    Place Explorer on the right and Inspector on the left (<kbd className="kbd">{mod}+Shift+\</kbd>).
                  </span>
                </div>
                <button
                  id="swap-sidebars-switch"
                  type="button"
                  role="switch"
                  aria-checked={appSettings.swapSidebars}
                  className="settings-switch"
                  onClick={onSwapSidebars}
                />
              </div>

              <div className="settings-row">
                <div className="settings-row-info">
                  <label htmlFor="show-sidebar-switch" className="settings-row-label">
                    Explorer Sidebar Visible
                  </label>
                  <span className="settings-row-hint">
                    Toggle the file explorer panel (<kbd className="kbd">{mod}+B</kbd>).
                  </span>
                </div>
                <button
                  id="show-sidebar-switch"
                  type="button"
                  role="switch"
                  aria-checked={appSettings.sidebarOpen}
                  className="settings-switch"
                  onClick={onToggleSidebar}
                />
              </div>

              <div className="settings-row">
                <div className="settings-row-info">
                  <label htmlFor="show-right-panel-switch" className="settings-row-label">
                    Inspector Panel Visible
                  </label>
                  <span className="settings-row-hint">
                    Toggle the inspector panel (<kbd className="kbd">{mod}+\</kbd>).
                  </span>
                </div>
                <button
                  id="show-right-panel-switch"
                  type="button"
                  role="switch"
                  aria-checked={appSettings.rightPanelOpen}
                  className="settings-switch"
                  onClick={onToggleRightPanel}
                />
              </div>

              <div className="settings-row">
                <div className="settings-row-info">
                  <span className="settings-row-label">Panel Widths</span>
                  <span className="settings-row-hint">
                    Explorer: {appSettings.leftSidebarWidth}px, Inspector: {appSettings.rightPanelWidth}px.
                  </span>
                </div>
                <button type="button" className="btn" onClick={onResetPanelWidths}>
                  Reset to 260px
                </button>
              </div>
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
                Open a vault to configure its note extension and tree sort order.
              </div>
            ) : (
              <div className="settings-group">
                <div className="settings-row">
                  <div className="settings-row-info">
                    <label htmlFor="default-ext-select" className="settings-row-label">
                      Default Note Extension
                    </label>
                    <span className="settings-row-hint">
                      Extension appended when creating a note without one.
                    </span>
                  </div>
                  <select
                    id="default-ext-select"
                    className="settings-select"
                    value={vaultSettings.defaultNoteExtension}
                    onChange={(e) => {
                      void onUpdateVaultSettings({
                        ...vaultSettings,
                        defaultNoteExtension: e.target.value,
                      });
                    }}
                  >
                    <option value="md">.md</option>
                    <option value="markdown">.markdown</option>
                    <option value="txt">.txt</option>
                  </select>
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <label htmlFor="sort-order-select" className="settings-row-label">
                      File Tree Sort Order
                    </label>
                    <span className="settings-row-hint">
                      Controls how files and folders are ordered in the Explorer.
                    </span>
                  </div>
                  <select
                    id="sort-order-select"
                    className="settings-select"
                    value={vaultSettings.sortOrder}
                    onChange={(e) => {
                      const nextOrder = e.target.value as SortOrder;
                      void onUpdateVaultSettings({
                        ...vaultSettings,
                        sortOrder: nextOrder,
                      });
                    }}
                  >
                    <option value="nameAsc">Name (A-Z)</option>
                    <option value="nameDesc">Name (Z-A)</option>
                    <option value="modifiedDesc">Modified (Newest)</option>
                    <option value="modifiedAsc">Modified (Oldest)</option>
                  </select>
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <label htmlFor="show-hidden-files-switch" className="settings-row-label">
                      Show Hidden Files
                    </label>
                    <span className="settings-row-hint">
                      Show dotfiles and hidden folders in Explorer. The internal <code>.vaultn</code> directory always stays hidden.
                    </span>
                  </div>
                  <button
                    id="show-hidden-files-switch"
                    type="button"
                    role="switch"
                    aria-checked={vaultSettings.showHiddenFiles}
                    className="settings-switch"
                    onClick={() => {
                      void onUpdateVaultSettings({
                        ...vaultSettings,
                        showHiddenFiles: !vaultSettings.showHiddenFiles,
                      });
                    }}
                  />
                </div>

                <div className="settings-row settings-row-stacked">
                  <div className="settings-row-top">
                    <div className="settings-row-info">
                      <label htmlFor="excluded-folders-input" className="settings-row-label">
                        Excluded Folders
                      </label>
                      <span className="settings-row-hint">
                        Folder names or relative paths hidden from Explorer (for example: <code>node_modules</code> or <code>archive/drafts</code>).
                      </span>
                    </div>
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

        {section === "keybindings" && (
          <section className="settings-panel" aria-labelledby="settings-keybindings-title">
            <header className="settings-panel-header">
              <div>
                <h2 id="settings-keybindings-title" className="settings-panel-title">
                  Keybindings
                </h2>
                <p className="settings-panel-desc">
                  Global overrides saved in <code>keybindings.json</code>. Use physical key codes like <code>Mod+KeyS</code> or <code>none</code> to unbind.
                </p>
              </div>
            </header>

            {shortcutConflicts.length > 0 && (
              <div className="settings-banner settings-banner-error" role="alert">
                <span>
                  {shortcutConflicts.length} shortcut conflict
                  {shortcutConflicts.length > 1 ? "s" : ""} detected:{" "}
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

            <div className="settings-keybindings-list">
              {commands.map((command) => {
                const effective = getEffectiveShortcut(command.id);
                const hasOverride = userKeybindings[command.id] !== undefined;
                const isEditing = editingCommandId === command.id;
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

                      {isEditing ? (
                        <form
                          className="settings-control"
                          onSubmit={(e) => {
                            e.preventDefault();
                            commitKeybinding(command.id);
                          }}
                        >
                          <input
                            className="settings-input settings-input-mono"
                            type="text"
                            value={draftShortcut}
                            aria-label={`Shortcut for ${command.title}`}
                            autoFocus
                            onChange={(e) => setDraftShortcut(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                e.preventDefault();
                                setEditingCommandId(null);
                                setShortcutError(null);
                              }
                            }}
                          />
                          <button type="submit" className="btn btn-primary">
                            Save
                          </button>
                          <button
                            type="button"
                            className="btn"
                            onClick={() => {
                              setEditingCommandId(null);
                              setShortcutError(null);
                            }}
                          >
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <>
                          <kbd className="kbd">{effective ?? "Unbound"}</kbd>
                          <button
                            type="button"
                            className="btn btn-xs"
                            onClick={() => startEditKeybinding(command.id)}
                          >
                            Edit
                          </button>
                          {hasOverride && (
                            <button
                              type="button"
                              className="btn btn-xs"
                              onClick={() => {
                                void onUpdateKeybinding(command.id, null);
                              }}
                            >
                              Reset
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
