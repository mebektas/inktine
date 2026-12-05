import { isSameOrDescendantPath, remapRenamedPath } from "../lib/relativePath";

export function remapExpandedFolders(
  expanded: Record<string, boolean>,
  fromPath: string,
  toPath: string,
): Record<string, boolean> {
  let changed = false;
  const untouched: [string, boolean][] = [];
  const remappedEntries: [string, boolean][] = [];

  for (const [key, isExpanded] of Object.entries(expanded)) {
    const nextKey = remapRenamedPath(key, fromPath, toPath);
    if (nextKey !== key) {
      changed = true;
      remappedEntries.push([nextKey, isExpanded]);
    } else {
      untouched.push([key, isExpanded]);
    }
  }

  if (!changed) {
    return expanded;
  }

  const next: Record<string, boolean> = {};
  for (const [key, isExpanded] of untouched) {
    next[key] = isExpanded;
  }
  for (const [key, isExpanded] of remappedEntries) {
    next[key] = isExpanded;
  }
  return next;
}

export function pruneExpandedFolders(
  expanded: Record<string, boolean>,
  deletedPath: string,
): Record<string, boolean> {
  let changed = false;
  const next: Record<string, boolean> = {};

  for (const [key, isExpanded] of Object.entries(expanded)) {
    if (isSameOrDescendantPath(key, deletedPath)) {
      changed = true;
    } else {
      next[key] = isExpanded;
    }
  }

  return changed ? next : expanded;
}
