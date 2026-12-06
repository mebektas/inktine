import type { TreeNode } from "../types/vault";

export function formatLocalDateStamp(date: Date = new Date()): string {
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getSiblingNamesInTree(
  nodes: readonly TreeNode[],
  parentPath: string | null,
): string[] {
  if (parentPath === null) {
    return nodes.map((node) => node.name);
  }

  const findChildren = (items: readonly TreeNode[]): TreeNode[] | null => {
    for (const item of items) {
      if (item.kind === "folder") {
        if (item.relativePath === parentPath) {
          return item.children ?? [];
        }
        if (item.children) {
          const found = findChildren(item.children);
          if (found !== null) {
            return found;
          }
        }
      }
    }
    return null;
  };

  const siblings = findChildren(nodes);
  return siblings ? siblings.map((node) => node.name) : [];
}

/**
 * Generates a smart dated note filename (`YYYY-MM-DD.ext`, or `YYYY-MM-DD-1.ext`, ...)
 * avoiding case-insensitive collisions against `existingNames`.
 */
export function computeSmartDatedNoteName(
  existingNames: readonly string[],
  defaultExtension = "md",
  date: Date = new Date(),
): string {
  const cleanExt = defaultExtension.trim().replace(/^\.+/, "").toLowerCase() || "md";
  const taken = new Set(existingNames.map((name) => name.toLowerCase()));
  const stamp = formatLocalDateStamp(date);

  const first = `${stamp}.${cleanExt}`;
  if (!taken.has(first.toLowerCase())) {
    return first;
  }

  for (let suffix = 1; suffix <= 10_000; suffix += 1) {
    const candidate = `${stamp}-${suffix}.${cleanExt}`;
    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
  }

  return `${stamp}-${Date.now()}.${cleanExt}`;
}

export function computeNewFolderName(existingNames: readonly string[]): string {
  const taken = new Set(existingNames.map((name) => name.toLowerCase()));
  const base = "Untitled Folder";
  if (!taken.has(base.toLowerCase())) {
    return base;
  }

  for (let suffix = 1; suffix <= 10_000; suffix += 1) {
    const candidate = `${base} ${suffix}`;
    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
  }

  return `${base} ${Date.now()}`;
}

export function getAncestorFolderPaths(relativePath: string): string[] {
  const parts = relativePath.split("/").filter((part) => part.length > 0);
  if (parts.length <= 1) {
    return [];
  }
  const ancestors: string[] = [];
  for (let i = 0; i < parts.length - 1; i += 1) {
    ancestors.push(parts.slice(0, i + 1).join("/"));
  }
  return ancestors;
}

export function hasAnyFolder(nodes: readonly TreeNode[]): boolean {
  for (const node of nodes) {
    if (node.kind === "folder") {
      return true;
    }
  }
  return false;
}

export function treeContainsFolder(
  nodes: readonly TreeNode[],
  folderPath: string,
): boolean {
  for (const node of nodes) {
    if (node.kind === "folder") {
      if (node.relativePath === folderPath) {
        return true;
      }
      if (node.children && treeContainsFolder(node.children, folderPath)) {
        return true;
      }
    }
  }
  return false;
}

export function hasAnyExpandedFolder(
  nodes: readonly TreeNode[],
  expanded: Record<string, boolean>,
): boolean {
  for (const node of nodes) {
    if (node.kind === "folder") {
      if (expanded[node.relativePath]) {
        return true;
      }
      if (node.children && hasAnyExpandedFolder(node.children, expanded)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * If any folder in the tree is expanded, collapses all folders (`{}`).
 * Otherwise expands every first-level (top-level) folder in the tree.
 */
export function computeToggleCollapseExpand(
  nodes: readonly TreeNode[],
  expanded: Record<string, boolean>,
): Record<string, boolean> {
  if (hasAnyExpandedFolder(nodes, expanded)) {
    return {};
  }
  const next: Record<string, boolean> = {};
  for (const node of nodes) {
    if (node.kind === "folder") {
      next[node.relativePath] = true;
    }
  }
  return next;
}

export function listAllNoteFiles(nodes: readonly TreeNode[]): TreeNode[] {
  const files: TreeNode[] = [];
  const walk = (items: readonly TreeNode[]) => {
    for (const item of items) {
      if (item.kind === "file") {
        files.push(item);
      } else if (item.children) {
        walk(item.children);
      }
    }
  };
  walk(nodes);
  return files;
}

export function validateExcludedFolderInput(raw: string): {
  value: string | null;
  error: string | null;
} {
  const trimmed = raw.trim().replace(/^\/+|\/+$/g, "");
  if (!trimmed) {
    return { value: null, error: "Enter a folder name or relative path." };
  }
  if (trimmed.includes("\\") || /[\x00-\x1f\x7f]/.test(trimmed)) {
    return { value: null, error: "Use forward slashes (/) without control characters." };
  }
  const segments = trimmed.split("/").map((seg) => seg.trim());
  if (segments.some((seg) => seg.length === 0 || seg === "." || seg === "..")) {
    return { value: null, error: "Path cannot contain empty, '.' or '..' segments." };
  }
  if (segments[0].toLowerCase() === ".vaultn") {
    return { value: null, error: ".vaultn is always hidden automatically." };
  }
  return { value: segments.join("/"), error: null };
}
