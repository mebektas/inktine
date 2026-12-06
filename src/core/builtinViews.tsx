import { EditorPane } from "../components/EditorPane";
import { FileIcon, FolderIcon, SettingsIcon, VaultIcon } from "../components/Icons";
import { RightPanel } from "../components/RightPanel";
import { SettingsView, type SettingsViewProps } from "../components/SettingsView";
import { Sidebar, type SidebarProps } from "../components/Sidebar";
import { WelcomeView } from "../components/WelcomeView";
import { baseNameFromRelativePath } from "../lib/relativePath";
import type { DocumentState, RecentVaultInfo, VaultInfo } from "../types/vault";
import type { SidebarRegistry } from "./sidebarRegistry";
import type { ViewRegistry } from "./viewRegistry";

export interface MainViewHost {
  vault: VaultInfo | null;
  recentVaults: RecentVaultInfo[];
  getDocument: (relativePath: string) => DocumentState | undefined;
  onOpenVault: () => void;
  onOpenRecentVault: (id: string) => void;
  onRemoveRecentVault: (id: string) => void;
  onNewNote: () => void;
  onChangeContent: (relativePath: string, nextContent: string) => void;
  settingsProps: SettingsViewProps;
}

export type SidebarViewHost = SidebarProps;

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
    render: ({ host }) => <Sidebar {...host} />,
  });

  registry.registerSidebarView({
    id: "inspector",
    title: "Inspector",
    slot: "right",
    order: 0,
    render: () => <RightPanel />,
  });
}
