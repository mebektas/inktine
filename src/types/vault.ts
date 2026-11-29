export interface VaultInfo {
  name: string;
}

export type NodeKind = "folder" | "file";

export interface TreeNode {
  name: string;
  relativePath: string;
  kind: NodeKind;
  children?: TreeNode[];
}

export type SortOrder = "foldersFirst" | "alphabetical";

export interface VaultSettings {
  defaultNoteExtension: string;
  sortOrder: SortOrder;
}

export type SaveStatus = "saved" | "dirty" | "saving" | "error";

export type TabKind = "markdown" | "welcome";

export interface WelcomeTab {
  id: string;
  kind: "welcome";
  title: string;
}

export interface MarkdownTab {
  id: string;
  kind: "markdown";
  title: string;
  relativePath: string;
  content: string;
  savedContent: string;
  isLoading: boolean;
  saveStatus: SaveStatus;
  errorMessage: string | null;
}

export type AppTab = WelcomeTab | MarkdownTab;
