/** Helpers for vault-relative paths. The IPC boundary always uses `/` separators. */

export function joinRelativePath(parentPath: string | null, name: string): string {
  const cleanName = name.trim();
  if (!parentPath) {
    return cleanName;
  }
  return `${parentPath}/${cleanName}`;
}

export function parentRelativePath(relativePath: string): string | null {
  const idx = relativePath.lastIndexOf("/");
  if (idx <= 0) {
    return null;
  }
  return relativePath.slice(0, idx);
}

export function baseNameFromRelativePath(relativePath: string): string {
  const idx = relativePath.lastIndexOf("/");
  return idx === -1 ? relativePath : relativePath.slice(idx + 1);
}

export function replaceBaseName(relativePath: string, newName: string): string {
  return joinRelativePath(parentRelativePath(relativePath), newName);
}

export function ensureNoteExtension(name: string, defaultExt = "md"): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed.includes(".")) {
    return trimmed;
  }
  return `${trimmed}.${defaultExt}`;
}

export function isSameOrDescendantPath(targetPath: string, basePath: string): boolean {
  return targetPath === basePath || targetPath.startsWith(`${basePath}/`);
}

export function remapRenamedPath(
  candidatePath: string,
  oldPrefix: string,
  newPrefix: string,
): string {
  if (candidatePath === oldPrefix) {
    return newPrefix;
  }
  if (candidatePath.startsWith(`${oldPrefix}/`)) {
    return `${newPrefix}${candidatePath.slice(oldPrefix.length)}`;
  }
  return candidatePath;
}
