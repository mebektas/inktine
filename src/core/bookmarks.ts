import {
  isSameOrDescendantPath,
  remapRenamedPath,
} from "../lib/relativePath";
import type {
  BookmarkGroupItem,
  BookmarkItem,
  BookmarkLeafItem,
  NodeKind,
  VaultBookmarks,
} from "../types/vault";

const BOOKMARKS_SCHEMA_VERSION = 2;
export const MAX_BOOKMARK_DEPTH = 6;
export const MAX_BOOKMARK_TITLE_CHARS = 120;

export const DEFAULT_VAULT_BOOKMARKS: VaultBookmarks = {
  version: BOOKMARKS_SCHEMA_VERSION,
  items: [],
};

export interface BookmarkGroupOption {
  id: string;
  title: string;
  depth: number;
  pathLabel: string;
}

export interface LocatedBookmark {
  item: BookmarkLeafItem;
  parentGroupId: string | null;
}

export function getBookmarkNodeKey(item: BookmarkItem): string {
  return item.kind === "group" ? `group:${item.id}` : `path:${item.relativePath}`;
}

function sanitizeBookmarkTitle(raw?: string): string | undefined {
  if (!raw) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return undefined;
  }
  return trimmed.slice(0, MAX_BOOKMARK_TITLE_CHARS);
}

function findLeafRecursive(
  items: readonly BookmarkItem[],
  relativePath: string,
  parentGroupId: string | null,
): LocatedBookmark | null {
  for (const item of items) {
    if (item.kind === "group") {
      const nested = findLeafRecursive(item.items, relativePath, item.id);
      if (nested) {
        return nested;
      }
    } else if (item.relativePath === relativePath) {
      return { item, parentGroupId };
    }
  }
  return null;
}

export function findBookmarkByPath(
  bookmarks: VaultBookmarks,
  relativePath: string,
): LocatedBookmark | null {
  return findLeafRecursive(bookmarks.items, relativePath, null);
}

export function isBookmarked(
  bookmarks: VaultBookmarks,
  relativePath: string,
): boolean {
  return findBookmarkByPath(bookmarks, relativePath) !== null;
}

export function listBookmarkGroups(
  bookmarks: VaultBookmarks,
): BookmarkGroupOption[] {
  const result: BookmarkGroupOption[] = [];

  const walk = (
    items: readonly BookmarkItem[],
    depth: number,
    ancestors: string[],
  ) => {
    for (const item of items) {
      if (item.kind === "group") {
        const nextAncestors = [...ancestors, item.title];
        result.push({
          id: item.id,
          title: item.title,
          depth,
          pathLabel: nextAncestors.join(" / "),
        });
        walk(item.items, depth + 1, nextAncestors);
      }
    }
  };

  walk(bookmarks.items, 0, []);
  return result;
}

function collectGroupIds(items: readonly BookmarkItem[], out: Set<string>): void {
  for (const item of items) {
    if (item.kind === "group") {
      out.add(item.id);
      collectGroupIds(item.items, out);
    }
  }
}

function generateUniqueGroupId(bookmarks: VaultBookmarks): string {
  const existing = new Set<string>();
  collectGroupIds(bookmarks.items, existing);
  const stamp = Date.now().toString(36);
  let seq = 1;
  while (existing.has(`bm-group-${stamp}-${seq}`)) {
    seq += 1;
  }
  return `bm-group-${stamp}-${seq}`;
}

export function getBookmarkGroupDepth(
  bookmarks: VaultBookmarks,
  groupId: string | null,
): number {
  if (groupId === null) {
    return 0;
  }
  const walk = (items: readonly BookmarkItem[], depth: number): number => {
    for (const item of items) {
      if (item.kind === "group") {
        if (item.id === groupId) {
          return depth;
        }
        const nested = walk(item.items, depth + 1);
        if (nested !== -1) {
          return nested;
        }
      }
    }
    return -1;
  };
  return walk(bookmarks.items, 1);
}

function findGroupById(
  items: readonly BookmarkItem[],
  groupId: string,
): BookmarkGroupItem | null {
  for (const item of items) {
    if (item.kind === "group") {
      if (item.id === groupId) {
        return item;
      }
      const nested = findGroupById(item.items, groupId);
      if (nested) {
        return nested;
      }
    }
  }
  return null;
}

function subtreeMaxGroupDepth(item: BookmarkItem): number {
  if (item.kind !== "group") {
    return 0;
  }
  let maxChild = 0;
  for (const child of item.items) {
    maxChild = Math.max(maxChild, subtreeMaxGroupDepth(child));
  }
  return 1 + maxChild;
}

function isGroupSameOrDescendant(
  bookmarks: VaultBookmarks,
  candidateGroupId: string,
  ancestorGroupId: string,
): boolean {
  if (candidateGroupId === ancestorGroupId) {
    return true;
  }
  const ancestor = findGroupById(bookmarks.items, ancestorGroupId);
  if (!ancestor) {
    return false;
  }
  return findGroupById(ancestor.items, candidateGroupId) !== null;
}

function findNodeAndParent(
  items: readonly BookmarkItem[],
  nodeKey: string,
  parentGroupId: string | null,
): { item: BookmarkItem; parentGroupId: string | null } | null {
  for (const item of items) {
    if (getBookmarkNodeKey(item) === nodeKey) {
      return { item, parentGroupId };
    }
    if (item.kind === "group") {
      const nested = findNodeAndParent(item.items, nodeKey, item.id);
      if (nested) {
        return nested;
      }
    }
  }
  return null;
}

export function canMoveBookmarkNode(
  bookmarks: VaultBookmarks,
  nodeKey: string,
  targetGroupId: string | null,
): boolean {
  const located = findNodeAndParent(bookmarks.items, nodeKey, null);
  if (!located) {
    return false;
  }
  if (located.parentGroupId === targetGroupId) {
    return false;
  }
  const targetDepth = getBookmarkGroupDepth(bookmarks, targetGroupId);
  if (targetDepth < 0) {
    return false;
  }
  if (located.item.kind === "group") {
    if (
      targetGroupId !== null &&
      isGroupSameOrDescendant(bookmarks, targetGroupId, located.item.id)
    ) {
      return false;
    }
    const movingDepth = subtreeMaxGroupDepth(located.item);
    if (targetDepth + movingDepth > MAX_BOOKMARK_DEPTH) {
      return false;
    }
  }
  return true;
}

function insertIntoGroup(
  items: readonly BookmarkItem[],
  targetGroupId: string | null,
  entry: BookmarkItem,
): { items: BookmarkItem[]; inserted: boolean } {
  if (targetGroupId === null) {
    return { items: [...items, entry], inserted: true };
  }
  let inserted = false;
  const next = items.map((item) => {
    if (item.kind !== "group") {
      return item;
    }
    if (item.id === targetGroupId) {
      inserted = true;
      return { ...item, items: [...item.items, entry] };
    }
    const childResult = insertIntoGroup(item.items, targetGroupId, entry);
    if (childResult.inserted) {
      inserted = true;
      return { ...item, items: childResult.items };
    }
    return item;
  });
  return { items: next, inserted };
}

function removeLeafRecursive(
  items: readonly BookmarkItem[],
  relativePath: string,
): { items: BookmarkItem[]; removed: boolean } {
  let removed = false;
  const next: BookmarkItem[] = [];
  for (const item of items) {
    if (item.kind === "group") {
      const child = removeLeafRecursive(item.items, relativePath);
      if (child.removed) {
        removed = true;
        next.push({ ...item, items: child.items });
      } else {
        next.push(item);
      }
    } else if (item.relativePath === relativePath) {
      removed = true;
    } else {
      next.push(item);
    }
  }
  return { items: removed ? next : [...items], removed };
}

function removeNodeByKey(
  items: readonly BookmarkItem[],
  nodeKey: string,
): { items: BookmarkItem[]; removed: BookmarkItem | null } {
  let removed: BookmarkItem | null = null;
  const next: BookmarkItem[] = [];
  for (const item of items) {
    if (getBookmarkNodeKey(item) === nodeKey) {
      removed = item;
      continue;
    }
    if (item.kind === "group") {
      const child = removeNodeByKey(item.items, nodeKey);
      if (child.removed) {
        removed = child.removed;
        next.push({ ...item, items: child.items });
      } else {
        next.push(item);
      }
    } else {
      next.push(item);
    }
  }
  return { items: removed ? next : [...items], removed };
}

export function addOrUpdateBookmark(
  bookmarks: VaultBookmarks,
  options: {
    relativePath: string;
    kind: NodeKind;
    title?: string;
    parentGroupId: string | null;
  },
): VaultBookmarks {
  const cleanTitle = sanitizeBookmarkTitle(options.title);
  const leaf: BookmarkLeafItem = {
    kind: options.kind,
    relativePath: options.relativePath,
    ...(cleanTitle ? { title: cleanTitle } : {}),
  };

  const withoutOld = removeLeafRecursive(bookmarks.items, options.relativePath).items;
  const inserted = insertIntoGroup(withoutOld, options.parentGroupId, leaf);
  const finalItems = inserted.inserted
    ? inserted.items
    : [...withoutOld, leaf];

  return {
    version: BOOKMARKS_SCHEMA_VERSION,
    items: finalItems,
  };
}

export function removeBookmark(
  bookmarks: VaultBookmarks,
  relativePath: string,
): VaultBookmarks {
  const result = removeLeafRecursive(bookmarks.items, relativePath);
  if (!result.removed) {
    return bookmarks;
  }
  return {
    version: BOOKMARKS_SCHEMA_VERSION,
    items: result.items,
  };
}

export function createBookmarkGroup(
  bookmarks: VaultBookmarks,
  rawTitle: string,
  parentGroupId: string | null,
): { bookmarks: VaultBookmarks; groupId: string | null } {
  const parentDepth = getBookmarkGroupDepth(bookmarks, parentGroupId);
  if (parentDepth < 0 || parentDepth >= MAX_BOOKMARK_DEPTH) {
    return { bookmarks, groupId: null };
  }

  const title = sanitizeBookmarkTitle(rawTitle) ?? "New Folder";
  const id = generateUniqueGroupId(bookmarks);
  const newGroup: BookmarkGroupItem = {
    kind: "group",
    id,
    title,
    items: [],
  };

  const inserted = insertIntoGroup(bookmarks.items, parentGroupId, newGroup);
  if (!inserted.inserted) {
    return { bookmarks, groupId: null };
  }

  return {
    bookmarks: {
      version: BOOKMARKS_SCHEMA_VERSION,
      items: inserted.items,
    },
    groupId: id,
  };
}

export function renameBookmarkGroup(
  bookmarks: VaultBookmarks,
  groupId: string,
  rawTitle: string,
): VaultBookmarks {
  const title = sanitizeBookmarkTitle(rawTitle);
  if (!title) {
    return bookmarks;
  }

  let changed = false;
  const walk = (items: readonly BookmarkItem[]): BookmarkItem[] =>
    items.map((item) => {
      if (item.kind !== "group") {
        return item;
      }
      if (item.id === groupId) {
        if (item.title === title) {
          return item;
        }
        changed = true;
        return { ...item, title };
      }
      const nextChildren = walk(item.items);
      return nextChildren === item.items ? item : { ...item, items: nextChildren };
    });

  const nextItems = walk(bookmarks.items);
  if (!changed) {
    return bookmarks;
  }
  return {
    version: BOOKMARKS_SCHEMA_VERSION,
    items: nextItems,
  };
}

export function deleteBookmarkGroup(
  bookmarks: VaultBookmarks,
  groupId: string,
): VaultBookmarks {
  const result = removeNodeByKey(bookmarks.items, `group:${groupId}`);
  if (!result.removed) {
    return bookmarks;
  }
  return {
    version: BOOKMARKS_SCHEMA_VERSION,
    items: result.items,
  };
}

export function reorderBookmarkNode(
  bookmarks: VaultBookmarks,
  nodeKey: string,
  direction: -1 | 1,
): VaultBookmarks {
  let changed = false;

  const walk = (items: readonly BookmarkItem[]): BookmarkItem[] => {
    const idx = items.findIndex((item) => getBookmarkNodeKey(item) === nodeKey);
    if (idx !== -1) {
      const target = idx + direction;
      if (target < 0 || target >= items.length) {
        return [...items];
      }
      const next = [...items];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved);
      changed = true;
      return next;
    }

    return items.map((item) => {
      if (item.kind !== "group") {
        return item;
      }
      const childNext = walk(item.items);
      return changed ? { ...item, items: childNext } : item;
    });
  };

  const nextItems = walk(bookmarks.items);
  if (!changed) {
    return bookmarks;
  }
  return {
    version: BOOKMARKS_SCHEMA_VERSION,
    items: nextItems,
  };
}

export function moveBookmarkNodeToGroup(
  bookmarks: VaultBookmarks,
  nodeKey: string,
  targetGroupId: string | null,
): VaultBookmarks {
  if (!canMoveBookmarkNode(bookmarks, nodeKey, targetGroupId)) {
    return bookmarks;
  }
  const removed = removeNodeByKey(bookmarks.items, nodeKey);
  if (!removed.removed) {
    return bookmarks;
  }
  const inserted = insertIntoGroup(removed.items, targetGroupId, removed.removed);
  if (!inserted.inserted) {
    return bookmarks;
  }
  return {
    version: BOOKMARKS_SCHEMA_VERSION,
    items: inserted.items,
  };
}

export function remapBookmarksForMove(
  bookmarks: VaultBookmarks,
  fromPath: string,
  toPath: string,
): VaultBookmarks {
  let changed = false;
  const seen = new Set<string>();

  const walk = (items: readonly BookmarkItem[]): BookmarkItem[] => {
    const next: BookmarkItem[] = [];
    for (const item of items) {
      if (item.kind === "group") {
        const nextChildren = walk(item.items);
        next.push({ ...item, items: nextChildren });
      } else {
        const remapped = remapRenamedPath(item.relativePath, fromPath, toPath);
        if (remapped !== item.relativePath) {
          changed = true;
        }
        if (!seen.has(remapped)) {
          seen.add(remapped);
          next.push(
            remapped === item.relativePath
              ? item
              : { ...item, relativePath: remapped },
          );
        } else {
          changed = true;
        }
      }
    }
    return next;
  };

  const nextItems = walk(bookmarks.items);
  return changed
    ? { version: BOOKMARKS_SCHEMA_VERSION, items: nextItems }
    : bookmarks;
}

export function pruneBookmarksForDelete(
  bookmarks: VaultBookmarks,
  deletedPath: string,
): VaultBookmarks {
  let changed = false;

  const walk = (items: readonly BookmarkItem[]): BookmarkItem[] => {
    const next: BookmarkItem[] = [];
    for (const item of items) {
      if (item.kind === "group") {
        const nextChildren = walk(item.items);
        next.push({ ...item, items: nextChildren });
      } else if (isSameOrDescendantPath(item.relativePath, deletedPath)) {
        changed = true;
      } else {
        next.push(item);
      }
    }
    return next;
  };

  const nextItems = walk(bookmarks.items);
  return changed
    ? { version: BOOKMARKS_SCHEMA_VERSION, items: nextItems }
    : bookmarks;
}
