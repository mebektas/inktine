import {
  registerBuiltinSidebarViews,
  registerBuiltinViews,
  type MainViewHost,
  type SidebarViewHost,
} from "./builtinViews";
import { CommandRegistry } from "./commandRegistry";
import { DocumentStore } from "./documentStore";
import { EditorSessionStore } from "./editorSessionStore";
import { EventBus, type InktineEvents } from "./eventBus";
import { VaultMediaCache } from "./mediaFiles";
import { SidebarRegistry } from "./sidebarRegistry";
import { SnippetManager } from "./snippetManager";
import { createAsyncPersister, type AsyncPersister } from "./themeEngine";
import { UnifiedUndoManager } from "./unifiedUndoManager";
import { VaultService } from "./vaultService";
import { ViewRegistry } from "./viewRegistry";
import { vaultFs } from "../lib/vaultFs";
import type {
  AppSettings,
  EditorSettings,
  KeybindingsMap,
  RecentVaultInfo,
  VaultBookmarks,
  VaultLayout,
  VaultSettings,
  VaultTheme,
} from "../types/vault";

export const DEFAULT_VAULT_SETTINGS: VaultSettings = {
  defaultNoteExtension: "md",
  sortOrder: "nameAsc",
  showHiddenFiles: false,
  showAttachmentsFolder: false,
  excludedFolders: [],
};

export const MAX_MERGE_UNDO_BYTES = 2 * 1024 * 1024;

export function areRecentVaultsEqual(
  a: readonly RecentVaultInfo[],
  b: readonly RecentVaultInfo[],
): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (
      a[i].id !== b[i].id ||
      a[i].name !== b[i].name ||
      a[i].parentHint !== b[i].parentHint
    ) {
      return false;
    }
  }
  return true;
}

export function areStringArraysEqual(
  a: readonly string[],
  b: readonly string[],
): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

export function areKeybindingsEqual(
  a: KeybindingsMap,
  b: KeybindingsMap,
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) {
    return false;
  }
  return keysA.every((key) => a[key] === b[key]);
}

export function areVaultThemesEqual(a: VaultTheme, b: VaultTheme): boolean {
  return (
    a.mode === b.mode &&
    a.darkSurface === b.darkSurface &&
    a.lightSurface === b.lightSurface &&
    a.useCustomAccent === b.useCustomAccent &&
    a.accentColor === b.accentColor &&
    a.editorFontSize === b.editorFontSize &&
    areStringArraysEqual(a.enabledSnippets, b.enabledSnippets)
  );
}

export function areEditorSettingsEqual(
  a: EditorSettings,
  b: EditorSettings,
): boolean {
  return (
    a.fontFamily === b.fontFamily &&
    a.readableLineWidth === b.readableLineWidth &&
    a.lineHeight === b.lineHeight &&
    a.tabSize === b.tabSize &&
    a.autoPairBrackets === b.autoPairBrackets &&
    a.wrapSelection === b.wrapSelection &&
    a.showInlineTitle === b.showInlineTitle
  );
}

export function hasFocusedEditableNativeUndo(): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) {
    return false;
  }
  if (
    active.dataset.cmEditor === "true" ||
    active.closest("[data-cm-editor='true']")
  ) {
    return false;
  }
  if (active.tagName === "INPUT" || active.tagName === "TEXTAREA") {
    return true;
  }
  return active.isContentEditable;
}

export interface CoreRuntime {
  eventBus: EventBus<InktineEvents>;
  vaultService: VaultService;
  documentStore: DocumentStore;
  editorSessionStore: EditorSessionStore;
  mediaCache: VaultMediaCache;
  commandRegistry: CommandRegistry;
  undoManager: UnifiedUndoManager;
  viewRegistry: ViewRegistry<MainViewHost>;
  sidebarRegistry: SidebarRegistry<SidebarViewHost>;
  snippetManager: SnippetManager;
  settingsPersister: AsyncPersister<AppSettings>;
  themePersister: AsyncPersister<VaultTheme>;
  layoutPersister: AsyncPersister<VaultLayout>;
  bookmarksPersister: AsyncPersister<VaultBookmarks>;
}

export function createCoreRuntime(): CoreRuntime {
  const eventBus = new EventBus<InktineEvents>();
  const vaultService = new VaultService(vaultFs, eventBus);
  const documentStore = new DocumentStore(vaultService, eventBus);
  const editorSessionStore = new EditorSessionStore(eventBus);
  const mediaCache = new VaultMediaCache(vaultFs);
  const commandRegistry = new CommandRegistry();
  const undoManager = new UnifiedUndoManager();
  const viewRegistry = new ViewRegistry<MainViewHost>();
  const sidebarRegistry = new SidebarRegistry<SidebarViewHost>();
  const snippetManager = new SnippetManager(eventBus);
  const settingsPersister = createAsyncPersister<AppSettings>(
    (next) => vaultService.writeAppSettings(next),
    (err) => {
      console.error("[settings] failed to persist AppSettings", err);
    },
  );
  const themePersister = createAsyncPersister<VaultTheme>(
    (next) => vaultService.writeVaultTheme(next),
    (err) => {
      console.error("[theme] failed to persist VaultTheme", err);
    },
  );
  const layoutPersister = createAsyncPersister<VaultLayout>(
    (next) => vaultService.writeVaultLayout(next),
    (err) => {
      console.error("[layout] failed to persist VaultLayout", err);
    },
  );
  const bookmarksPersister = createAsyncPersister<VaultBookmarks>(
    (next) => vaultService.saveBookmarks(next),
    (err) => {
      console.error("[bookmarks] failed to persist VaultBookmarks", err);
    },
  );

  registerBuiltinViews(viewRegistry);
  registerBuiltinSidebarViews(sidebarRegistry);

  return {
    eventBus,
    vaultService,
    documentStore,
    editorSessionStore,
    mediaCache,
    commandRegistry,
    undoManager,
    viewRegistry,
    sidebarRegistry,
    snippetManager,
    settingsPersister,
    themePersister,
    layoutPersister,
    bookmarksPersister,
  };
}
