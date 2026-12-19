import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import {
  DEFAULT_VAULT_SETTINGS,
  areVaultThemesEqual,
  type CoreRuntime,
} from "../core/appRuntime";
import { UNBOUND_SHORTCUT } from "../core/commandRegistry";
import { applyEditorSettingsToDocument } from "../core/editorSettings";
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_PANEL_WIDTH,
  applyAllPanelWidthCssVars,
  clampPanelWidth,
  stepZoomLevel,
} from "../core/layoutSettings";
import {
  DEFAULT_VAULT_THEME,
  applyVaultThemeToDocument,
  sanitizeVaultTheme,
  watchSystemThemePreference,
} from "../core/themeEngine";
import { formatError } from "../lib/errors";
import { vaultFs } from "../lib/vaultFs";
import type {
  AppSettings,
  CssSnippet,
  KeybindingsMap,
  VaultInfo,
  VaultSettings,
  VaultTheme,
} from "../types/vault";

export interface UseAppPreferencesParams {
  core: CoreRuntime;
  vaultRef: MutableRefObject<VaultInfo | null>;
  setSidebarError: Dispatch<SetStateAction<string | null>>;
}

export function useAppPreferences({
  core,
  vaultRef,
  setSidebarError,
}: UseAppPreferencesParams) {
  const [appSettings, setAppSettings] =
    useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [vaultSettings, setVaultSettings] = useState<VaultSettings>(
    DEFAULT_VAULT_SETTINGS,
  );
  const [vaultTheme, setVaultTheme] = useState<VaultTheme>(DEFAULT_VAULT_THEME);
  const [snippets, setSnippets] = useState<CssSnippet[]>([]);
  const [snippetsEmergencyDisabled, setSnippetsEmergencyDisabled] =
    useState<boolean>(false);
  const [userKeybindings, setUserKeybindings] = useState<KeybindingsMap>({});

  const appSettingsRef = useRef<AppSettings>(appSettings);
  appSettingsRef.current = appSettings;

  const vaultSettingsRef = useRef<VaultSettings>(vaultSettings);
  vaultSettingsRef.current = vaultSettings;

  const vaultThemeRef = useRef<VaultTheme>(vaultTheme);
  vaultThemeRef.current = vaultTheme;

  const snippetsRef = useRef<CssSnippet[]>(snippets);
  snippetsRef.current = snippets;

  const userKeybindingsRef = useRef<KeybindingsMap>(userKeybindings);
  userKeybindingsRef.current = userKeybindings;

  const applyAppSettingsImmediate = useCallback(
    (next: AppSettings) => {
      const prevZoom = appSettingsRef.current.zoomLevel;
      appSettingsRef.current = next;
      setAppSettings(next);
      core.commandRegistry.setUserKeybindings(next.keybindings);
      userKeybindingsRef.current = next.keybindings;
      setUserKeybindings(next.keybindings);
      applyAllPanelWidthCssVars(next);
      applyEditorSettingsToDocument(next.editor);
      core.settingsPersister.schedule(next);
      if (next.zoomLevel !== prevZoom) {
        void vaultFs.setWindowZoom(next.zoomLevel).catch(() => {});
      }
    },
    [core.commandRegistry, core.settingsPersister],
  );

  const updateAppSettings = useCallback(
    (
      updater: (prev: AppSettings) => AppSettings,
      meta?: { label?: string; coalesceKey?: string; recordUndo?: boolean },
    ) => {
      const prev = appSettingsRef.current;
      const next = updater(prev);
      if (next === prev) {
        return;
      }
      applyAppSettingsImmediate(next);
      if (meta?.recordUndo !== false && meta?.label) {
        core.undoManager.pushStep({
          label: meta.label,
          scope: "app",
          coalesceKey: meta.coalesceKey,
          undo: () => applyAppSettingsImmediate(prev),
          redo: () => applyAppSettingsImmediate(next),
        });
      }
    },
    [applyAppSettingsImmediate, core.undoManager],
  );

  const handleToggleSidebar = useCallback(() => {
    updateAppSettings(
      (prev) =>
        prev.leftSidebarPanels.length === 0
          ? prev
          : { ...prev, sidebarOpen: !prev.sidebarOpen },
      { label: "Toggle Primary Sidebar" },
    );
  }, [updateAppSettings]);

  const handleToggleRightPanel = useCallback(() => {
    updateAppSettings(
      (prev) =>
        prev.rightSidebarPanels.length === 0
          ? prev
          : { ...prev, rightPanelOpen: !prev.rightPanelOpen },
      { label: "Toggle Secondary Sidebar" },
    );
  }, [updateAppSettings]);

  const handleSwapSidebars = useCallback(() => {
    updateAppSettings(
      (prev) => ({
        ...prev,
        swapSidebars: !prev.swapSidebars,
      }),
      { label: "Swap Sidebars" },
    );
  }, [updateAppSettings]);

  const handleCommitLeftWidth = useCallback(
    (width: number) => {
      const clamped = clampPanelWidth(width);
      updateAppSettings(
        (prev) =>
          prev.leftSidebarWidth === clamped
            ? prev
            : { ...prev, leftSidebarWidth: clamped },
        { recordUndo: false },
      );
    },
    [updateAppSettings],
  );

  const handleCommitRightWidth = useCallback(
    (width: number) => {
      const clamped = clampPanelWidth(width);
      updateAppSettings(
        (prev) =>
          prev.rightPanelWidth === clamped
            ? prev
            : { ...prev, rightPanelWidth: clamped },
        { recordUndo: false },
      );
    },
    [updateAppSettings],
  );

  const handleResetPanelWidths = useCallback(() => {
    updateAppSettings(
      (prev) =>
        prev.leftSidebarWidth === DEFAULT_PANEL_WIDTH &&
        prev.rightPanelWidth === DEFAULT_PANEL_WIDTH
          ? prev
          : {
              ...prev,
              leftSidebarWidth: DEFAULT_PANEL_WIDTH,
              rightPanelWidth: DEFAULT_PANEL_WIDTH,
            },
      { label: "Reset Panel Widths" },
    );
  }, [updateAppSettings]);

  const handleAdjustZoom = useCallback(
    (action: "in" | "out" | "reset") => {
      const nextZoom = stepZoomLevel(appSettingsRef.current.zoomLevel, action);
      if (nextZoom === appSettingsRef.current.zoomLevel) {
        return;
      }
      updateAppSettings(
        (prev) => ({ ...prev, zoomLevel: nextZoom }),
        {
          label:
            action === "reset"
              ? "Reset Window Zoom"
              : `Window Zoom (${Math.round(nextZoom * 100)}%)`,
          coalesceKey: action === "reset" ? undefined : "app.zoomLevel",
        },
      );
    },
    [updateAppSettings],
  );

  const applyVaultThemeImmediate = useCallback(
    (next: VaultTheme) => {
      vaultThemeRef.current = next;
      setVaultTheme(next);
      applyVaultThemeToDocument(next);
      core.snippetManager.apply(snippetsRef.current, next.enabledSnippets);
      core.themePersister.schedule(next);
    },
    [core.snippetManager, core.themePersister],
  );

  const handleUpdateVaultTheme = useCallback(
    (
      updater: (prev: VaultTheme) => VaultTheme,
      meta?: { label?: string; coalesceKey?: string; recordUndo?: boolean },
    ) => {
      const prev = vaultThemeRef.current;
      const next = sanitizeVaultTheme(updater(prev));
      if (areVaultThemesEqual(prev, next)) {
        return;
      }
      applyVaultThemeImmediate(next);
      if (meta?.recordUndo !== false) {
        core.undoManager.pushStep({
          label: meta?.label ?? "Appearance setting",
          scope: "vault",
          coalesceKey: meta?.coalesceKey,
          undo: () => applyVaultThemeImmediate(prev),
          redo: () => applyVaultThemeImmediate(next),
        });
      }
    },
    [applyVaultThemeImmediate, core.undoManager],
  );

  const handleUpdateVaultSettings = useCallback(
    async (
      next: VaultSettings,
      meta?: { label?: string; recordUndo?: boolean },
    ) => {
      const prev = vaultSettingsRef.current;
      try {
        const saved = await core.vaultService.writeVaultSettings(next);
        if (meta?.recordUndo !== false) {
          core.undoManager.pushStep({
            label: meta?.label ?? "Vault setting",
            scope: "vault",
            undo: async () => {
              await core.vaultService.writeVaultSettings(prev);
            },
            redo: async () => {
              await core.vaultService.writeVaultSettings(saved);
            },
          });
        }
      } catch (err) {
        setSidebarError(formatError(err));
      }
    },
    [core.undoManager, core.vaultService, setSidebarError],
  );

  const handleReloadSnippets = useCallback(async () => {
    try {
      const loaded = await core.vaultService.listCssSnippets();
      snippetsRef.current = loaded;
      setSnippets(loaded);
      core.snippetManager.apply(loaded, vaultThemeRef.current.enabledSnippets);
    } catch (err) {
      setSidebarError(formatError(err));
    }
  }, [core.snippetManager, core.vaultService, setSidebarError]);

  const handleEmergencyDisableSnippets = useCallback(() => {
    core.snippetManager.emergencyDisable();
    if (!vaultRef.current) {
      return;
    }
    const nextTheme = sanitizeVaultTheme({
      ...vaultThemeRef.current,
      enabledSnippets: [],
    });
    vaultThemeRef.current = nextTheme;
    setVaultTheme(nextTheme);
    core.themePersister.schedule(nextTheme);
  }, [core.snippetManager, core.themePersister, vaultRef]);

  const handleReenableSnippets = useCallback(() => {
    core.snippetManager.resetEmergencyDisable();
    setSnippetsEmergencyDisabled(false);
  }, [core.snippetManager]);

  const handleUpdateKeybinding = useCallback(
    (
      commandId: string,
      shortcut: string | null,
      reassignConflictIds?: string[],
    ) => {
      const cmdTitle = core.commandRegistry.get(commandId)?.title ?? commandId;
      updateAppSettings(
        (prev) => {
          const nextBindings: KeybindingsMap = { ...prev.keybindings };
          if (reassignConflictIds) {
            for (const conflictId of reassignConflictIds) {
              nextBindings[conflictId] = UNBOUND_SHORTCUT;
            }
          }
          if (shortcut === null) {
            delete nextBindings[commandId];
          } else {
            nextBindings[commandId] = shortcut;
          }
          return { ...prev, keybindings: nextBindings };
        },
        {
          label:
            shortcut === null
              ? `Reset shortcut (${cmdTitle})`
              : shortcut === UNBOUND_SHORTCUT
                ? `Unbind shortcut (${cmdTitle})`
                : `Change shortcut (${cmdTitle})`,
        },
      );
    },
    [core.commandRegistry, updateAppSettings],
  );

  useEffect(() => {
    applyVaultThemeToDocument(vaultThemeRef.current);
    if (vaultTheme.mode !== "system") {
      return;
    }
    return watchSystemThemePreference((prefersDark) => {
      applyVaultThemeToDocument(vaultThemeRef.current, !prefersDark);
    });
  }, [vaultTheme.mode]);

  return {
    appSettings,
    setAppSettings,
    appSettingsRef,
    vaultSettings,
    setVaultSettings,
    vaultSettingsRef,
    vaultTheme,
    setVaultTheme,
    vaultThemeRef,
    snippets,
    setSnippets,
    snippetsRef,
    snippetsEmergencyDisabled,
    setSnippetsEmergencyDisabled,
    userKeybindings,
    setUserKeybindings,
    userKeybindingsRef,
    applyAppSettingsImmediate,
    updateAppSettings,
    handleToggleSidebar,
    handleToggleRightPanel,
    handleSwapSidebars,
    handleCommitLeftWidth,
    handleCommitRightWidth,
    handleResetPanelWidths,
    handleAdjustZoom,
    applyVaultThemeImmediate,
    handleUpdateVaultTheme,
    handleUpdateVaultSettings,
    handleReloadSnippets,
    handleEmergencyDisableSnippets,
    handleReenableSnippets,
    handleUpdateKeybinding,
  };
}
