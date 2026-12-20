import { describe, expect, it } from "vitest";
import {
  applyIndexEntryCreated,
  applyIndexEntryDeleted,
  applyIndexEntryMoved,
  applyIndexFileTagsUpdate,
  filterFilesByTag,
  fuzzyScore,
  listVaultTags,
  parseVaultBarInput,
  searchVaultBarEntries,
} from "../vaultBarIndex";
import type { VaultSpotlightIndex } from "../../types/vault";

const SAMPLE_INDEX: VaultSpotlightIndex = {
  folders: ["docs", "docs/guides", "journal"],
  files: [
    {
      relativePath: "docs/guides/architecture.md",
      name: "architecture.md",
      tags: ["core", "rust"],
    },
    {
      relativePath: "docs/roadmap.md",
      name: "roadmap.md",
      tags: ["planning", "core"],
    },
    {
      relativePath: "journal/2026-12-06.md",
      name: "2026-12-06.md",
      tags: ["daily"],
    },
  ],
};

describe("VaultBarIndex", () => {
  it("parses all 5 Vaultbar prefix modes cleanly", () => {
    expect(parseVaultBarInput("arch")).toEqual({ mode: "files", query: "arch" });
    expect(parseVaultBarInput("? tokio")).toEqual({ mode: "fulltext", query: "tokio" });
    expect(parseVaultBarInput("> undo")).toEqual({ mode: "commands", query: "undo" });
    expect(parseVaultBarInput(", font")).toEqual({ mode: "settings", query: "font" });
    expect(parseVaultBarInput("/ rust")).toEqual({ mode: "tags", query: "rust" });
  });

  it("scores fuzzy matches and scopes file/folder search inside a folder", () => {
    expect(fuzzyScore("arch", "architecture.md")).toBeGreaterThan(
      fuzzyScore("arch", "a_r_c_h.md") ?? 0,
    );
    expect(fuzzyScore("zzz", "architecture.md")).toBeNull();

    const scoped = searchVaultBarEntries(SAMPLE_INDEX, "", "docs");
    expect(scoped.map((item) => item.relativePath)).toEqual([
      "docs/guides/architecture.md",
      "docs/roadmap.md",
      "docs/guides",
    ]);

    const filtered = searchVaultBarEntries(SAMPLE_INDEX, "road", "docs");
    expect(filtered).toHaveLength(1);
    expect(filtered[0].relativePath).toBe("docs/roadmap.md");
  });

  it("aggregates unique tags with counts and filters notes by selected tag", () => {
    const tags = listVaultTags(SAMPLE_INDEX, "");
    expect(tags).toEqual([
      { tag: "core", count: 2 },
      { tag: "daily", count: 1 },
      { tag: "planning", count: 1 },
      { tag: "rust", count: 1 },
    ]);

    const coreNotes = filterFilesByTag(SAMPLE_INDEX, "core");
    expect(coreNotes.map((f) => f.relativePath)).toEqual([
      "docs/guides/architecture.md",
      "docs/roadmap.md",
    ]);
  });

  it("applies incremental watcher updates for file creation, edits, moves, and deletions", () => {
    let next = applyIndexEntryCreated(SAMPLE_INDEX, {
      kind: "file",
      relativePath: "journal/new.md",
      name: "new.md",
    });
    next = applyIndexEntryCreated(next, {
      kind: "folder",
      relativePath: "journal/drafts",
      name: "drafts",
    });
    expect(next.files.some((f) => f.relativePath === "journal/new.md")).toBe(true);
    expect(next.folders).toContain("journal/drafts");

    next = applyIndexFileTagsUpdate(
      next,
      "journal/2026-12-06.md",
      ["daily", "release"],
    );
    expect(filterFilesByTag(next, "release").map((f) => f.relativePath)).toEqual([
      "journal/2026-12-06.md",
    ]);

    next = applyIndexEntryMoved(next, "docs", "archive/docs");
    expect(next.folders).toContain("archive/docs/guides");
    expect(
      next.files.some((f) => f.relativePath === "archive/docs/guides/architecture.md"),
    ).toBe(true);

    next = applyIndexEntryDeleted(next, "archive/docs");
    expect(next.files.map((f) => f.relativePath)).toEqual([
      "journal/2026-12-06.md",
      "journal/new.md",
    ]);
    expect(next.folders).toEqual(["journal", "journal/drafts"]);
  });
});
