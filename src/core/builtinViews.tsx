import { useSyncExternalStore } from "react";
import { BookmarksPanel, type BookmarksPanelProps } from "../components/BookmarksPanel";
import { EditorPane } from "../components/EditorPane";
import {
  BookmarkIcon,
  FileIcon,
  FolderIcon,
  InspectorIcon,
  SettingsIcon,
  VaultIcon,
} from "../components/Icons";
import { RightPanel, type RightPanelProps } from "../components/RightPanel";
import { SettingsView, type SettingsViewProps } from "../components/SettingsView";
import { Sidebar, type SidebarProps } from "../components/Sidebar";
import { WelcomeView } from "../components/WelcomeView";
import type { ResolvedLinkTarget } from "../editor/linkNavigation";
import { baseNameFromRelativePath } from "../lib/relativePath";
import type {
  EditorSettings,
  RecentVaultInfo,
  VaultInfo,
} from "../types/vault";
import type { SplitDirection } from "./layoutTree";
import type { CommandRegistry } from "./commandRegistry";
import type { DocumentStore } from "./documentStore";
import type { EditorSessionStore } from "./editorSessionStore";
import type { SidebarRegistry } from "./sidebarRegistry";
import type { UnifiedUndoManager } from "./unifiedUndoManager";
import type { ViewRegistry } from "./viewRegistry";

export interface MainViewHost {
  vault: VaultInfo | null;
  recentVaults: RecentVaultInfo[];
  editorSettings: EditorSettings;
  documentStore: DocumentStore;
  editorSessionStore: EditorSessionStore;
  commandRegistry: CommandRegistry;
  undoManager: UnifiedUndoManager;
  onOpenVault: () => void;
  onOpenRecentVault: (id: string) => void;
  onRemoveRecentVault: (id: string) => void;
  onNewNote: () => void;
  onChangeContent: (relativePath: string, nextContent: string) => void;
  onRenameNote: (
    relativePath: string,
    newFileName: string,
  ) => Promise<string | null>;
  onOpenLink: (target: ResolvedLinkTarget) => void;
  isNoteBookmarked: (relativePath: string) => boolean;
  onToggleBookmarkNote: (relativePath: string) => void;
  onSplitNote: (relativePath: string, direction: SplitDirection) => void;
  onDuplicateNote: (relativePath: string) => void;
  onRevealNoteInExplorer: (relativePath: string) => void;
  onRevealNoteInFileManager: (relativePath: string) => void;
  onGetNoteFullPath: (relativePath: string) => Promise<string>;
  onStartRenameNoteInExplorer: (relativePath: string) => void;
  onTrashNote: (relativePath: string) => void;
  onReloadFromDisk: (relativePath: string) => void;
  onKeepMine: (relativePath: string) => void;
  onCloseExternallyDeleted: (relativePath: string) => void;
  settingsProps: SettingsViewProps;
}

function MarkdownEditorView({
  documentStore,
  editorSettings,
  editorSessionStore,
  commandRegistry,
  undoManager,
  relativePath,
  onChangeContent,
  onRenameNote,
  onOpenLink,
  isBookmarked,
  onToggleBookmark,
  onSplitNote,
  onDuplicateNote,
  onRevealInExplorer,
  onRevealInFileManager,
  onGetFullPath,
  onStartRenameInExplorer,
  onTrashNote,
  onReloadFromDisk,
  onKeepMine,
  onCloseExternallyDeleted,
}: {
  documentStore: DocumentStore;
  editorSettings: EditorSettings;
  editorSessionStore: EditorSessionStore;
  commandRegistry: CommandRegistry;
  undoManager: UnifiedUndoManager;
  relativePath: string;
  onChangeContent: (relativePath: string, nextContent: string) => void;
  onRenameNote: (
    relativePath: string,
    newFileName: string,
  ) => Promise<string | null>;
  onOpenLink: (target: ResolvedLinkTarget) => void;
  isBookmarked: boolean;
  onToggleBookmark: (relativePath: string) => void;
  onSplitNote: (relativePath: string, direction: SplitDirection) => void;
  onDuplicateNote: (relativePath: string) => void;
  onRevealInExplorer: (relativePath: string) => void;
  onRevealInFileManager: (relativePath: string) => void;
  onGetFullPath: (relativePath: string) => Promise<string>;
  onStartRenameInExplorer: (relativePath: string) => void;
  onTrashNote: (relativePath: string) => void;
  onReloadFromDisk: (relativePath: string) => void;
  onKeepMine: (relativePath: string) => void;
  onCloseExternallyDeleted: (relativePath: string) => void;
}) {
  const doc = useSyncExternalStore(documentStore.subscribe, () =>
    documentStore.get(relativePath),
  );
  if (!doc) {
    return (
      <div className="pane-host">
        <div className="editor-loading">Loading {relativePath}...</div>
      </div>
    );
  }
  return (
    <EditorPane
      doc={doc}
      editorSettings={editorSettings}
      editorSessionStore={editorSessionStore}
      commandRegistry={commandRegistry}
      undoManager={undoManager}
      onChangeContent={onChangeContent}
      onRenameNote={onRenameNote}
      onOpenLink={onOpenLink}
      isBookmarked={isBookmarked}
      onToggleBookmark={onToggleBookmark}
      onSplitNote={onSplitNote}
      onDuplicateNote={onDuplicateNote}
      onRevealInExplorer={onRevealInExplorer}
      onRevealInFileManager={onRevealInFileManager}
      onGetFullPath={onGetFullPath}
      onStartRenameInExplorer={onStartRenameInExplorer}
      onTrashNote={onTrashNote}
      onReloadFromDisk={onReloadFromDisk}
      onKeepMine={onKeepMine}
      onCloseExternallyDeleted={onCloseExternallyDeleted}
    />
  );
}

export interface SidebarViewHost {
  explorer: SidebarProps;
  bookmarks: BookmarksPanelProps;
  inspector: RightPanelProps;
}

export function registerBuiltinViews(registry: ViewRegistry<MainViewHost>): void {
  registry.registerView({
    type: "welcome",
    title: () => "Welcome",
    icon: VaultIcon,
    allowMultiple: false,
    resourceKind: "none",
    render: ({ host }) => (
      <WelcomeView
        vault={host.vault}
        recentVaults={host.recentVaults}
        onOpenVault={host.onOpenVault}
        onOpenRecentVault={host.onOpenRecentVault}
        onRemoveRecentVault={host.onRemoveRecentVault}
        onNewNote={host.onNewNote}
      />
    ),
  });

  registry.registerView({
    type: "markdown",
    title: (resourceId) => baseNameFromRelativePath(resourceId),
    icon: FileIcon,
    allowMultiple: false,
    resourceKind: "file",
    render: ({ host, view }) => (
      <MarkdownEditorView
        documentStore={host.documentStore}
        editorSettings={host.editorSettings}
        editorSessionStore={host.editorSessionStore}
        commandRegistry={host.commandRegistry}
        undoManager={host.undoManager}
        relativePath={view.resourceId}
        onChangeContent={host.onChangeContent}
        onRenameNote={host.onRenameNote}
        onOpenLink={host.onOpenLink}
        isBookmarked={host.isNoteBookmarked(view.resourceId)}
        onToggleBookmark={host.onToggleBookmarkNote}
        onSplitNote={host.onSplitNote}
        onDuplicateNote={host.onDuplicateNote}
        onRevealInExplorer={host.onRevealNoteInExplorer}
        onRevealInFileManager={host.onRevealNoteInFileManager}
        onGetFullPath={host.onGetNoteFullPath}
        onStartRenameInExplorer={host.onStartRenameNoteInExplorer}
        onTrashNote={host.onTrashNote}
        onReloadFromDisk={host.onReloadFromDisk}
        onKeepMine={host.onKeepMine}
        onCloseExternallyDeleted={host.onCloseExternallyDeleted}
      />
    ),
  });

  registry.registerView({
    type: "settings",
    title: () => "Settings",
    icon: SettingsIcon,
    allowMultiple: false,
    resourceKind: "none",
    render: ({ host }) => <SettingsView {...host.settingsProps} />,
  });
}

export function registerBuiltinSidebarViews(
  registry: SidebarRegistry<SidebarViewHost>,
): void {
  registry.registerSidebarView({
    id: "explorer",
    title: "Explorer",
    slot: "left",
    order: 0,
    icon: FolderIcon,
    render: ({ host }) => <Sidebar {...host.explorer} />,
  });

  registry.registerSidebarView({
    id: "bookmarks",
    title: "Bookmarks",
    slot: "left",
    order: 1,
    icon: BookmarkIcon,
    render: ({ host }) => <BookmarksPanel {...host.bookmarks} />,
  });

  registry.registerSidebarView({
    id: "inspector",
    title: "Inspector",
    slot: "right",
    order: 0,
    icon: InspectorIcon,
    render: ({ host }) => <RightPanel {...host.inspector} />,
  });
}
