import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  CommandDescriptor,
  ShortcutConflict,
} from "../core/commandRegistry";
import {
  SETTINGS_SECTIONS,
  filterSettingsCatalog,
  findSettingById,
  type SettingsSectionId,
} from "../core/settingsCatalog";
import { isMacOS } from "../lib/platform";
import type {
  AppSettings,
  CssSnippet,
  InksyncPreferencesPatch,
  InksyncRunResult,
  InksyncSetupRequest,
  InksyncStatus,
  KeybindingsMap,
  TrashUnusedAttachmentsResult,
  UnusedAttachmentsReport,
  VaultInfo,
  VaultSettings,
  VaultTheme,
} from "../types/vault";
import { CloseIcon, SearchIcon } from "./Icons";
import { AboutSettingsSection } from "./settings/AboutSettingsSection";
import { AppearanceSettingsSection } from "./settings/AppearanceSettingsSection";
import { EditorSettingsSection } from "./settings/EditorSettingsSection";
import { GeneralSettingsSection } from "./settings/GeneralSettingsSection";
import { HotkeysSettingsSection } from "./settings/HotkeysSettingsSection";
import { InksyncSettingsSection } from "./settings/InksyncSettingsSection";
import { VaultSettingsSection } from "./settings/VaultSettingsSection";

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
  inksyncStatus: InksyncStatus | null;
  inksyncSyncing: boolean;
  inksyncError: string | null;
  inksyncSummary: string | null;
  onRefreshInksyncStatus: () => Promise<InksyncStatus | null>;
  onSetupInksync: (request: InksyncSetupRequest) => Promise<InksyncRunResult>;
  onSyncNowInksync: (options?: {
    passphrase?: string | null;
    rememberPassphrase?: boolean | null;
  }) => Promise<InksyncRunResult | null>;
  onUpdateInksyncPreferences: (
    patch: InksyncPreferencesPatch,
  ) => Promise<InksyncStatus>;
  onForgetInksyncPassphrase: () => Promise<InksyncStatus>;
  onDisconnectInksync: () => Promise<InksyncStatus>;
  onOpenInksyncConflictFile: (relativePath: string) => void;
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
  inksyncStatus,
  inksyncSyncing,
  inksyncError,
  inksyncSummary,
  onRefreshInksyncStatus,
  onSetupInksync,
  onSyncNowInksync,
  onUpdateInksyncPreferences,
  onForgetInksyncPassphrase,
  onDisconnectInksync,
  onOpenInksyncConflictFile,
}: SettingsViewProps) {
  const [section, setSection] = useState<SettingsSectionId>("general");
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightedSettingId, setHighlightedSettingId] = useState<string | null>(
    null,
  );
  const [systemFonts, setSystemFonts] = useState<string[]>([]);
  const fontsLoadedRef = useRef(false);

  const contentRef = useRef<HTMLDivElement | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMac = isMacOS();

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

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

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
  // (e.g. from Inkbar `,` mode or global settings search).
  useEffect(() => {
    if (navigationTarget) {
      focusSettingCard(navigationTarget.settingId);
    }
  }, [focusSettingCard, navigationTarget]);

  const searchResults = useMemo(
    () => (searchQuery.trim() ? filterSettingsCatalog(searchQuery) : []),
    [searchQuery],
  );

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
            {item.id === "inksync" &&
              inksyncStatus?.config.enabled &&
              (inksyncError || inksyncStatus.config.lastError) && (
                <span className="settings-nav-badge">!</span>
              )}
            {item.id === "hotkeys" && shortcutConflicts.length > 0 && (
              <span className="settings-nav-badge">
                {shortcutConflicts.length}
              </span>
            )}
          </button>
        ))}
      </nav>

      <div ref={contentRef} className="settings-content">
        {isSearching ? (
          <section
            className="settings-panel"
            aria-label="Settings search results"
          >
            <header className="settings-panel-header">
              <div>
                <h2 className="settings-panel-title">Search Results</h2>
                <p className="settings-panel-desc">
                  Showing {searchResults.length} matching setting
                  {searchResults.length === 1 ? "" : "s"} for &ldquo;
                  {searchQuery.trim()}&rdquo;.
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
                      <span className="settings-row-hint">
                        {entry.description}
                      </span>
                    </div>
                    <span className="settings-section-pill">
                      {entry.sectionLabel}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        ) : (
          <>
            {section === "general" && (
              <GeneralSettingsSection
                appSettings={appSettings}
                highlightedSettingId={highlightedSettingId}
                onAdjustZoom={onAdjustZoom}
                onToggleSidebar={onToggleSidebar}
                onToggleRightPanel={onToggleRightPanel}
                onSwapSidebars={onSwapSidebars}
                onResetPanelWidths={onResetPanelWidths}
                onUpdateAppSettings={onUpdateAppSettings}
              />
            )}

            {section === "editor" && (
              <EditorSettingsSection
                editor={appSettings.editor}
                systemFonts={systemFonts}
                highlightedSettingId={highlightedSettingId}
                onUpdateAppSettings={onUpdateAppSettings}
              />
            )}

            {section === "appearance" && (
              <AppearanceSettingsSection
                vault={vault}
                vaultTheme={vaultTheme}
                snippets={snippets}
                snippetsEmergencyDisabled={snippetsEmergencyDisabled}
                emergencySnippetShortcut={emergencySnippetShortcut}
                isMac={isMac}
                highlightedSettingId={highlightedSettingId}
                onUpdateVaultTheme={onUpdateVaultTheme}
                onReloadSnippets={onReloadSnippets}
                onEmergencyDisableSnippets={onEmergencyDisableSnippets}
                onReenableSnippets={onReenableSnippets}
              />
            )}

            {section === "vault" && (
              <VaultSettingsSection
                vault={vault}
                vaultSettings={vaultSettings}
                highlightedSettingId={highlightedSettingId}
                onUpdateVaultSettings={onUpdateVaultSettings}
                onOpenAttachmentsFolder={onOpenAttachmentsFolder}
                onScanUnusedAttachments={onScanUnusedAttachments}
                onTrashUnusedAttachments={onTrashUnusedAttachments}
              />
            )}

            {section === "inksync" && (
              <InksyncSettingsSection
                vault={vault}
                status={inksyncStatus}
                syncing={inksyncSyncing}
                errorMessage={inksyncError}
                lastSummary={inksyncSummary}
                highlightedSettingId={highlightedSettingId}
                onRefreshStatus={onRefreshInksyncStatus}
                onSetupInksync={onSetupInksync}
                onSyncNow={onSyncNowInksync}
                onUpdatePreferences={onUpdateInksyncPreferences}
                onForgetPassphrase={onForgetInksyncPassphrase}
                onDisconnect={onDisconnectInksync}
                onOpenConflictFile={onOpenInksyncConflictFile}
              />
            )}

            {section === "hotkeys" && (
              <HotkeysSettingsSection
                commands={commands}
                userKeybindings={userKeybindings}
                shortcutConflicts={shortcutConflicts}
                isMac={isMac}
                highlightedSettingId={highlightedSettingId}
                getEffectiveShortcut={getEffectiveShortcut}
                findConflictingCommands={findConflictingCommands}
                onSetCommandRoutingSuspended={onSetCommandRoutingSuspended}
                onUpdateKeybinding={onUpdateKeybinding}
              />
            )}

            {section === "about" && (
              <AboutSettingsSection
                vault={vault}
                emergencySnippetShortcut={emergencySnippetShortcut}
                isMac={isMac}
                highlightedSettingId={highlightedSettingId}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
