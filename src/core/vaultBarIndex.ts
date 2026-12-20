import {
  baseNameFromRelativePath,
  isSameOrDescendantPath,
  remapRenamedPath,
} from "../lib/relativePath";
import type {
  SpotlightFileEntry,
  TreeNode,
  VaultSpotlightIndex,
} from "../types/vault";

export type VaultBarMode =
  | "files"
  | "fulltext"
  | "commands"
  | "settings"
  | "tags";

export interface ParsedVaultBarQuery {
  mode: VaultBarMode;
  query: string;
}

export interface VaultBarEntryHit {
  kind: "file" | "folder";
  relativePath: string;
  name: string;
  tags: string[];
  score: number;
}

export interface VaultBarTagHit {
  tag: string;
  count: number;
}

export const EMPTY_SPOTLIGHT_INDEX: VaultSpotlightIndex = {
  files: [],
  folders: [],
};

export function parseVaultBarInput(raw: string): ParsedVaultBarQuery {
  if (raw.startsWith("?")) {
    return { mode: "fulltext", query: raw.slice(1).trim() };
  }
  if (raw.startsWith(">")) {
    return { mode: "commands", query: raw.slice(1).trim() };
  }
  if (raw.startsWith(",")) {
    return { mode: "settings", query: raw.slice(1).trim() };
  }
  if (raw.startsWith("/")) {
    return { mode: "tags", query: raw.slice(1).trim() };
  }
  return { mode: "files", query: raw.trim() };
}

function fuzzyScoreNormalized(q: string, target: string): number | null {
  const t = target.toLowerCase();
  if (t === q) {
    return 1000;
  }
  if (t.startsWith(q)) {
    return 800 - (t.length - q.length) * 0.5;
  }

  let score = 0;
  let qi = 0;
  let consecutive = 0;

  for (let ti = 0; ti < t.length && qi < q.length; ti += 1) {
    if (t[ti] === q[qi]) {
      qi += 1;
      consecutive += 1;
      const isBoundary =
        ti === 0 ||
        t[ti - 1] === "/" ||
        t[ti - 1] === "-" ||
        t[ti - 1] === "_" ||
        t[ti - 1] === " " ||
        t[ti - 1] === ".";
      score += 10 + consecutive * 6 + (isBoundary ? 18 : 0);
    } else {
      consecutive = 0;
      score -= 0.2;
    }
  }

  if (qi < q.length) {
    return null;
  }
  return Math.max(1, score - t.length * 0.05);
}

/**
 * Fast, deterministic fuzzy subsequence scorer.
 * Returns `null` when `query` is not a subsequence of `target`.
 */
export function fuzzyScore(query: string, target: string): number | null {
  const q = query.trim().toLowerCase();
  if (!q) {
    return 1;
  }
  return fuzzyScoreNormalized(q, target);
}

export function searchVaultBarEntries(
  index: VaultSpotlightIndex,
  query: string,
  folderScope: string | null,
  limit = 60,
): VaultBarEntryHit[] {
  const q = query.trim().toLowerCase();
  const hits: VaultBarEntryHit[] = [];

  for (const file of index.files) {
    if (
      folderScope &&
      (file.relativePath === folderScope ||
        !isSameOrDescendantPath(file.relativePath, folderScope))
    ) {
      continue;
    }
    let best: number;
    if (!q) {
      best = 121;
    } else {
      const nameScore = fuzzyScoreNormalized(q, file.name);
      const pathScore = fuzzyScoreNormalized(q, file.relativePath);
      if (nameScore === null && pathScore === null) {
        continue;
      }
      best = Math.max(
        nameScore !== null ? nameScore + 120 : -Infinity,
        pathScore ?? -Infinity,
      );
    }
    hits.push({
      kind: "file",
      relativePath: file.relativePath,
      name: file.name,
      tags: file.tags,
      score: best,
    });
  }

  if (q || hits.length < limit) {
    for (const folderPath of index.folders) {
      if (
        folderScope &&
        (folderPath === folderScope ||
          !isSameOrDescendantPath(folderPath, folderScope))
      ) {
        continue;
      }
      const name = baseNameFromRelativePath(folderPath);
      let best: number;
      if (!q) {
        best = 61;
      } else {
        const nameScore = fuzzyScoreNormalized(q, name);
        const pathScore = fuzzyScoreNormalized(q, folderPath);
        if (nameScore === null && pathScore === null) {
          continue;
        }
        best = Math.max(
          nameScore !== null ? nameScore + 60 : -Infinity,
          pathScore ?? -Infinity,
        );
      }
      hits.push({
        kind: "folder",
        relativePath: folderPath,
        name,
        tags: [],
        score: best,
      });
    }
  }

  hits.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    if (a.kind !== b.kind) {
      return a.kind === "file" ? -1 : 1;
    }
    return a.relativePath.localeCompare(b.relativePath);
  });

  return hits.slice(0, limit);
}

export function listVaultTags(
  index: VaultSpotlightIndex,
  query: string,
): VaultBarTagHit[] {
  const counts = new Map<string, number>();
  for (const file of index.files) {
    for (const tag of file.tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }

  const needle = query.trim().replace(/^#/, "").toLowerCase();
  const hits: VaultBarTagHit[] = [];

  for (const [tag, count] of counts.entries()) {
    if (!needle || fuzzyScoreNormalized(needle, tag) !== null) {
      hits.push({ tag, count });
    }
  }

  hits.sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  return hits;
}

export function filterFilesByTag(
  index: VaultSpotlightIndex,
  tag: string,
  query = "",
): SpotlightFileEntry[] {
  const normalized = tag.trim().replace(/^#/, "").toLowerCase();
  const q = query.trim().toLowerCase();
  return index.files.filter((file) => {
    if (!file.tags.includes(normalized)) {
      return false;
    }
    if (!q) {
      return true;
    }
    return (
      fuzzyScoreNormalized(q, file.name) !== null ||
      fuzzyScoreNormalized(q, file.relativePath) !== null
    );
  });
}

export function applyIndexEntryCreated(
  index: VaultSpotlightIndex,
  node: Pick<TreeNode, "kind" | "relativePath" | "name" | "modifiedMs">,
): VaultSpotlightIndex {
  if (node.kind === "folder") {
    if (index.folders.includes(node.relativePath)) {
      return index;
    }
    return {
      ...index,
      folders: [...index.folders, node.relativePath].sort(),
    };
  }
  if (index.files.some((file) => file.relativePath === node.relativePath)) {
    return index;
  }
  const nextFiles = [
    ...index.files,
    {
      relativePath: node.relativePath,
      name: node.name || baseNameFromRelativePath(node.relativePath),
      modifiedMs: node.modifiedMs ?? Date.now(),
      tags: [],
    },
  ].sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  return { ...index, files: nextFiles };
}

export function applyIndexFileTagsUpdate(
  index: VaultSpotlightIndex,
  relativePath: string,
  tags: string[],
): VaultSpotlightIndex {
  const existingIdx = index.files.findIndex(
    (entry) => entry.relativePath === relativePath,
  );
  if (existingIdx !== -1) {
    const nextFiles = [...index.files];
    nextFiles[existingIdx] = {
      ...nextFiles[existingIdx],
      tags: [...tags],
      modifiedMs: Date.now(),
    };
    return { ...index, files: nextFiles };
  }

  const nextFiles = [
    ...index.files,
    {
      relativePath,
      name: baseNameFromRelativePath(relativePath),
      modifiedMs: Date.now(),
      tags: [...tags],
    },
  ].sort((a, b) => a.relativePath.localeCompare(b.relativePath));

  return { ...index, files: nextFiles };
}

export function applyIndexEntryMoved(
  index: VaultSpotlightIndex,
  fromPath: string,
  toPath: string,
): VaultSpotlightIndex {
  let changed = false;

  const nextFiles = index.files.map((file) => {
    const remapped = remapRenamedPath(file.relativePath, fromPath, toPath);
    if (remapped === file.relativePath) {
      return file;
    }
    changed = true;
    return {
      ...file,
      relativePath: remapped,
      name: baseNameFromRelativePath(remapped),
    };
  });

  const nextFolders = index.folders.map((folder) => {
    const remapped = remapRenamedPath(folder, fromPath, toPath);
    if (remapped !== folder) {
      changed = true;
    }
    return remapped;
  });

  if (!changed) {
    return index;
  }

  nextFiles.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  nextFolders.sort();
  return { files: nextFiles, folders: nextFolders };
}

export function applyIndexEntryDeleted(
  index: VaultSpotlightIndex,
  deletedPath: string,
): VaultSpotlightIndex {
  const nextFiles = index.files.filter(
    (file) => !isSameOrDescendantPath(file.relativePath, deletedPath),
  );
  const nextFolders = index.folders.filter(
    (folder) => !isSameOrDescendantPath(folder, deletedPath),
  );
  if (
    nextFiles.length === index.files.length &&
    nextFolders.length === index.folders.length
  ) {
    return index;
  }
  return { files: nextFiles, folders: nextFolders };
}
