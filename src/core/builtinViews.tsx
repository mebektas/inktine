import { lazy, Suspense, useSyncExternalStore } from "react";
import { BookmarksPanel, type BookmarksPanelProps } from "../components/BookmarksPanel";
import { EditorPane } from "../components/EditorPane";
import { GraphViewPane } from "../components/GraphViewPane";
import {
  BookmarkIcon,
  FileIcon,
  FolderIcon,
  GraphIcon,
  ImageIcon,
  InspectorIcon,
  PdfIcon,
  SettingsIcon,
  VaultIcon,
} from "../components/Icons";
import { ImagePreviewPane } from "../components/ImagePreviewPane";
import { RightPanel, type RightPanelProps } from "../components/RightPanel";
import type { SettingsViewProps } from "../components/SettingsView";
import { Sidebar, type SidebarProps } from "../components/Sidebar";
import { WelcomeView } from "../components/WelcomeView";

const LazyPdfPreviewPane = lazy(() =>
  import("../components/PdfPreviewPane").then((mod) => ({
    default: mod.PdfPreviewPane,
  })),
);

const LazySettingsView = lazy(() =>
  import("../components/SettingsView").then((mod) => ({
    default: mod.SettingsView,
  })),
);
import type { OpenFileOptions } from "../components/FileTree";
import type { ResolvedLinkTarget } from "../editor/linkNavigation";
import { baseNameFromRelativePath } from "../lib/relativePath";
import type {
  ConsumeDroppedAttachmentsResult,
  EditorSettings,
  RecentVaultInfo,
  SpotlightFileEntry,
  VaultInfo,
  WikilinkCandidate,
} from "../types/vault";
import type { SplitDirection } from "./layoutTree";
import type { CommandRegistry } from "./commandRegistry";
import type { DocumentStore } from "./documentStore";
import type { EditorSessionStore } from "./editorSessionStore";
import type { VaultMediaCache } from "./mediaFiles";
import type { SidebarRegistry } from "./sidebarRegistry";
import type { UnifiedUndoManager } from "./unifiedUndoManager";
import type { ViewRegistry } from "./viewRegistry";

export interface MainViewHost {
  vault: VaultInfo | null;
  recentVaults: RecentVaultInfo[];
  vaultFiles: readonly SpotlightFileEntry[];
  editorSettings: EditorSettings;
  documentStore: DocumentStore;
  editorSessionStore: EditorSessionStore;
  mediaCache: VaultMediaCache;
  commandRegistry: CommandRegistry;
  undoManager: UnifiedUndoManager;
  wikilinkCandidates: readonly WikilinkCandidate[];
  indexVersion: number;
  onOpenVault: () => void;
  onCreateVault: () => void;
  onOpenRecentVault: (id: string) => void;
  onRemoveRecentVault: (id: string) => void;
  onNewNote: () => void;
  onOpenVaultBar: () => void;
  onOpenGraph: () => void;
  onOpenSettings: () => void;
  onOpenNoteFromGraph: (relativePath: string, options?: OpenFileOptions) => void;
  onCreateUnresolvedNote: (rawTarget: string, sourcePath?: string) => void;
  onChangeContent: (relativePath: string, nextContent: string) => void;
  onSaveAttachment: (fileName: string, data: Uint8Array) => Promise<string>;
  onConsumeDroppedAttachments: (
    dropId: string,
  ) => Promise<ConsumeDroppedAttachmentsResult>;
  onImportClipboardFiles: () => Promise<ConsumeDroppedAttachmentsResult>;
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
  onNotify: (message: string, kind?: "info" | "error") => void;
  onReloadFromDisk: (relativePath: string) => void;
  onKeepMine: (relativePath: string) => void;
  onCloseExternallyDeleted: (relativePath: string) => void;
  settingsProps: SettingsViewProps;
}

function MarkdownEditorView({
  documentStore,
  editorSettings,
  editorSessionStore,
  mediaCache,
  commandRegistry,
  undoManager,
  wikilinkCandidates,
  relativePath,
  onChangeContent,
  onSaveAttachment,
  onConsumeDroppedAttachments,
  onImportClipboardFiles,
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
  onNotify,
  onReloadFromDisk,
  onKeepMine,
  onCloseExternallyDeleted,
}: {
  documentStore: DocumentStore;
  editorSettings: EditorSettings;
  editorSessionStore: EditorSessionStore;
  mediaCache: VaultMediaCache;
  commandRegistry: CommandRegistry;
  undoManager: UnifiedUndoManager;
  wikilinkCandidates: readonly WikilinkCandidate[];
  relativePath: string;
  onChangeContent: (relativePath: string, nextContent: string) => void;
  onSaveAttachment: (fileName: string, data: Uint8Array) => Promise<string>;
  onConsumeDroppedAttachments: (
    dropId: string,
  ) => Promise<ConsumeDroppedAttachmentsResult>;
  onImportClipboardFiles: () => Promise<ConsumeDroppedAttachmentsResult>;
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
  onNotify: (message: string, kind?: "info" | "error") => void;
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
      mediaCache={mediaCache}
      commandRegistry={commandRegistry}
      undoManager={undoManager}
      wikilinkCandidates={wikilinkCandidates}
      onChangeContent={onChangeContent}
      onSaveAttachment={onSaveAttachment}
      onConsumeDroppedAttachments={onConsumeDroppedAttachments}
      onImportClipboardFiles={onImportClipboardFiles}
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
      onNotify={onNotify}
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
        vaultFiles={host.vaultFiles}
        onOpenVault={host.onOpenVault}
        onCreateVault={host.onCreateVault}
        onOpenRecentVault={host.onOpenRecentVault}
        onRemoveRecentVault={host.onRemoveRecentVault}
        onNewNote={host.onNewNote}
        onOpenVaultBar={host.onOpenVaultBar}
        onOpenGraph={host.onOpenGraph}
        onOpenSettings={host.onOpenSettings}
        onOpenNote={(relativePath) => host.onOpenNoteFromGraph(relativePath)}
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
        mediaCache={host.mediaCache}
        commandRegistry={host.commandRegistry}
        undoManager={host.undoManager}
        wikilinkCandidates={host.wikilinkCandidates}
        relativePath={view.resourceId}
        onChangeContent={host.onChangeContent}
        onSaveAttachment={host.onSaveAttachment}
        onConsumeDroppedAttachments={host.onConsumeDroppedAttachments}
        onImportClipboardFiles={host.onImportClipboardFiles}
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
        onNotify={host.onNotify}
        onReloadFromDisk={host.onReloadFromDisk}
        onKeepMine={host.onKeepMine}
        onCloseExternallyDeleted={host.onCloseExternallyDeleted}
      />
    ),
  });

  registry.registerView({
    type: "image",
    title: (resourceId) => baseNameFromRelativePath(resourceId),
    icon: ImageIcon,
    allowMultiple: false,
    resourceKind: "file",
    render: ({ host, view }) => (
      <ImagePreviewPane
        relativePath={view.resourceId}
        mediaCache={host.mediaCache}
        isBookmarked={host.isNoteBookmarked(view.resourceId)}
        onToggleBookmark={host.onToggleBookmarkNote}
        onSplitFile={host.onSplitNote}
        onRevealInExplorer={host.onRevealNoteInExplorer}
        onRevealInFileManager={host.onRevealNoteInFileManager}
        onGetFullPath={host.onGetNoteFullPath}
        onTrashFile={host.onTrashNote}
        onNotify={host.onNotify}
      />
    ),
  });

  registry.registerView({
    type: "pdf",
    title: (resourceId) => baseNameFromRelativePath(resourceId),
    icon: PdfIcon,
    allowMultiple: false,
    resourceKind: "file",
    render: ({ host, view }) => (
      <Suspense
        fallback={
          <div className="pane-host">
            <div className="editor-loading">Loading PDF viewer...</div>
          </div>
        }
      >
        <LazyPdfPreviewPane
          relativePath={view.resourceId}
          mediaCache={host.mediaCache}
          isBookmarked={host.isNoteBookmarked(view.resourceId)}
          onToggleBookmark={host.onToggleBookmarkNote}
          onSplitFile={host.onSplitNote}
          onRevealInExplorer={host.onRevealNoteInExplorer}
          onRevealInFileManager={host.onRevealNoteInFileManager}
          onGetFullPath={host.onGetNoteFullPath}
          onTrashFile={host.onTrashNote}
          onNotify={host.onNotify}
        />
      </Suspense>
    ),
  });

  registry.registerView({
    type: "graph",
    title: () => "Graph View",
    icon: GraphIcon,
    allowMultiple: false,
    resourceKind: "none",
    render: ({ host }) => (
      <GraphViewPane
        vault={host.vault}
        mode="global"
        centerPath={null}
        indexVersion={host.indexVersion}
        onOpenNote={host.onOpenNoteFromGraph}
        onCreateUnresolvedNote={(rawTarget) =>
          host.onCreateUnresolvedNote(rawTarget)
        }
      />
    ),
  });

  registry.registerView({
    type: "local-graph",
    title: (resourceId) => `Graph: ${baseNameFromRelativePath(resourceId)}`,
    icon: GraphIcon,
    allowMultiple: true,
    resourceKind: "file",
    render: ({ host, view }) => (
      <GraphViewPane
        vault={host.vault}
        mode="local"
        centerPath={view.resourceId}
        indexVersion={host.indexVersion}
        onOpenNote={host.onOpenNoteFromGraph}
        onCreateUnresolvedNote={(rawTarget) =>
          host.onCreateUnresolvedNote(rawTarget, view.resourceId)
        }
      />
    ),
  });

  registry.registerView({
    type: "settings",
    title: () => "Settings",
    icon: SettingsIcon,
    allowMultiple: false,
    resourceKind: "none",
    render: ({ host }) => (
      <Suspense
        fallback={
          <div className="pane-host">
            <div className="editor-loading">Loading Settings...</div>
          </div>
        }
      >
        <LazySettingsView {...host.settingsProps} />
      </Suspense>
    ),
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
