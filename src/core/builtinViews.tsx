import { EditorPane } from "../components/EditorPane";
import type { PendingCreate } from "../components/FileTree";
import { FileIcon, FolderIcon, SettingsIcon, VaultIcon } from "../components/Icons";
import { RightPanel } from "../components/RightPanel";
import { SettingsView, type SettingsViewProps } from "../components/SettingsView";
import { Sidebar } from "../components/Sidebar";
import { WelcomeView } from "../components/WelcomeView";
import { baseNameFromRelativePath } from "../lib/relativePath";
import type { DocumentState, TreeNode, VaultInfo } from "../types/vault";
import type { SidebarRegistry } from "./sidebarRegistry";
import type { ViewRegistry } from "./viewRegistry";

export interface MainViewHost {
  vault: VaultInfo | null;
  getDocument: (relativePath: string) => DocumentState | undefined;
  onOpenVault: () => void;
  onNewNote: () => void;
  onChangeContent: (relativePath: string, nextContent: string) => void;
  onSaveNow: (relativePath: string) => void;
  settingsProps: SettingsViewProps;
}

export interface SidebarViewHost {
  vault: VaultInfo | null;
  tree: TreeNode[];
  activeFilePath: string | null;
  selectedFolderPath: string | null;
  expandedFolders: Record<string, boolean>;
  pendingCreate: PendingCreate | null;
  errorMessage: string | null;
  settingsOpen: boolean;
  onDismissError: () => void;
  onOpenVault: () => void;
  onOpenSettings: () => void;
  onRefreshTree: () => void;
  onStartCreate: (kind: "note" | "folder") => void;
  onSubmitCreate: (name: string) => void;
  onCancelCreate: () => void;
  onToggleFolder: (folderPath: string) => void;
  onSelectFolder: (folderPath: string | null) => void;
  onOpenFile: (filePath: string) => void;
  onRenameEntry: (relativePath: string, newName: string) => Promise<void>;
  onDeleteEntry: (relativePath: string) => Promise<void>;
  onCloseRightPanel: () => void;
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
        onOpenVault={host.onOpenVault}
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
    render: ({ host, view }) => {
      const doc = host.getDocument(view.resourceId);
      if (!doc) {
        return (
          <div className="pane-host">
            <div className="editor-loading">Loading {view.resourceId}...</div>
          </div>
        );
      }
      return (
        <EditorPane
          doc={doc}
          onChangeContent={host.onChangeContent}
          onSaveNow={host.onSaveNow}
        />
      );
    },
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
    render: ({ host }) => (
      <Sidebar
        vault={host.vault}
        tree={host.tree}
        activeFilePath={host.activeFilePath}
        selectedFolderPath={host.selectedFolderPath}
        expandedFolders={host.expandedFolders}
        pendingCreate={host.pendingCreate}
        errorMessage={host.errorMessage}
        settingsOpen={host.settingsOpen}
        onDismissError={host.onDismissError}
        onOpenVault={host.onOpenVault}
        onOpenSettings={host.onOpenSettings}
        onRefreshTree={host.onRefreshTree}
        onStartCreate={host.onStartCreate}
        onSubmitCreate={host.onSubmitCreate}
        onCancelCreate={host.onCancelCreate}
        onToggleFolder={host.onToggleFolder}
        onSelectFolder={host.onSelectFolder}
        onOpenFile={host.onOpenFile}
        onRenameEntry={host.onRenameEntry}
        onDeleteEntry={host.onDeleteEntry}
      />
    ),
  });

  registry.registerSidebarView({
    id: "inspector",
    title: "Inspector",
    slot: "right",
    order: 0,
    render: ({ host }) => <RightPanel onClose={host.onCloseRightPanel} />,
  });
}
