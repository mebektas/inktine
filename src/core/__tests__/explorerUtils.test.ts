import { describe, expect, it } from "vitest";
import type { TreeNode } from "../../types/vault";
import {
  computeNewFolderName,
  computeSmartDatedNoteName,
  computeToggleCollapseExpand,
  getAncestorFolderPaths,
  getSiblingNamesInTree,
  listAllNoteFiles,
  treeContainsFolder,
  validateExcludedFolderInput,
} from "../explorerUtils";

const SAMPLE_TREE: TreeNode[] = [
  {
    name: "notes",
    relativePath: "notes",
    kind: "folder",
    children: [
      {
        name: "nested",
        relativePath: "notes/nested",
        kind: "folder",
        children: [
          {
            name: "deep.md",
            relativePath: "notes/nested/deep.md",
            kind: "file",
          },
        ],
      },
      {
        name: "2026-12-06.md",
        relativePath: "notes/2026-12-06.md",
        kind: "file",
      },
    ],
  },
  {
    name: "archive",
    relativePath: "archive",
    kind: "folder",
    children: [],
  },
  {
    name: "readme.md",
    relativePath: "readme.md",
    kind: "file",
  },
];

describe("explorerUtils", () => {
  it("generates YYYY-MM-DD smart dated note names with collision suffixes", () => {
    const fixedDate = new Date(2026, 11, 6); // 2026-12-06 local
    expect(computeSmartDatedNoteName([], "md", fixedDate)).toBe("2026-12-06.md");
    expect(
      computeSmartDatedNoteName(["2026-12-06.md"], "md", fixedDate),
    ).toBe("2026-12-06-1.md");
    expect(
      computeSmartDatedNoteName(
        ["2026-12-06.MD", "2026-12-06-1.md", "2026-12-06-2.md"],
        ".md",
        fixedDate,
      ),
    ).toBe("2026-12-06-3.md");
    expect(computeSmartDatedNoteName([], "txt", fixedDate)).toBe("2026-12-06.txt");
  });

  it("generates non-colliding new folder names", () => {
    expect(computeNewFolderName([])).toBe("Untitled Folder");
    expect(computeNewFolderName(["Untitled Folder"])).toBe("Untitled Folder 1");
    expect(
      computeNewFolderName(["untitled folder", "Untitled Folder 1"]),
    ).toBe("Untitled Folder 2");
  });

  it("extracts sibling names and ancestor folder paths accurately", () => {
    expect(getSiblingNamesInTree(SAMPLE_TREE, null)).toEqual([
      "notes",
      "archive",
      "readme.md",
    ]);
    expect(getSiblingNamesInTree(SAMPLE_TREE, "notes")).toEqual([
      "nested",
      "2026-12-06.md",
    ]);
    expect(getAncestorFolderPaths("notes/nested/deep.md")).toEqual([
      "notes",
      "notes/nested",
    ]);
    expect(getAncestorFolderPaths("readme.md")).toEqual([]);
  });

  it("toggles collapse all when any folder is expanded, else expands first level only", () => {
    const firstLevelExpanded = computeToggleCollapseExpand(SAMPLE_TREE, {});
    expect(firstLevelExpanded).toEqual({
      notes: true,
      archive: true,
    });
    expect(firstLevelExpanded["notes/nested"]).toBeUndefined();

    const collapsed = computeToggleCollapseExpand(SAMPLE_TREE, {
      "notes/nested": true,
    });
    expect(collapsed).toEqual({});
  });

  it("flattens all file nodes in tree order and detects folder membership", () => {
    expect(listAllNoteFiles(SAMPLE_TREE).map((n) => n.relativePath)).toEqual([
      "notes/nested/deep.md",
      "notes/2026-12-06.md",
      "readme.md",
    ]);
    expect(treeContainsFolder(SAMPLE_TREE, "notes")).toBe(true);
    expect(treeContainsFolder(SAMPLE_TREE, "notes/nested")).toBe(true);
    expect(treeContainsFolder(SAMPLE_TREE, "readme.md")).toBe(false);
    expect(treeContainsFolder(SAMPLE_TREE, "excluded")).toBe(false);
  });

  it("validates excluded folder input safely", () => {
    expect(validateExcludedFolderInput("  node_modules/ ")).toEqual({
      value: "node_modules",
      error: null,
    });
    expect(validateExcludedFolderInput("archive/drafts")).toEqual({
      value: "archive/drafts",
      error: null,
    });
    expect(validateExcludedFolderInput(".scription").value).toBeNull();
    expect(validateExcludedFolderInput("../escape").value).toBeNull();
    expect(validateExcludedFolderInput("a\\b").value).toBeNull();
    expect(validateExcludedFolderInput("   ").value).toBeNull();
  });
});
