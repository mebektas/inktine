import { describe, expect, it } from "vitest";
import {
  computeNoteStats,
  extractMarkdownOutline,
  isValidFrontmatterKey,
  parseFrontmatter,
  removeFrontmatterProperty,
  upsertFrontmatterProperty,
} from "../noteInspector";

describe("noteInspector outline extraction", () => {
  it("extracts ATX headings with exact offsets while ignoring frontmatter and fenced code", () => {
    const content = [
      "---",
      "title: My Note",
      "# not a heading inside yaml",
      "---",
      "# Main **Title**",
      "Some text here.",
      "```bash",
      "# comment inside code block",
      "```",
      "## Section [Two](https://example.com) ##",
      "~~~md",
      "### ignored tilde fence",
      "~~~",
      "### Sub `code` Heading",
    ].join("\n");

    const outline = extractMarkdownOutline(content);
    expect(outline.map((h) => ({ level: h.level, text: h.text, line: h.lineNumber }))).toEqual([
      { level: 1, text: "Main Title", line: 5 },
      { level: 2, text: "Section Two", line: 10 },
      { level: 3, text: "Sub code Heading", line: 14 },
    ]);

    for (const h of outline) {
      expect(content.slice(h.offset, h.offset + h.level)).toBe("#".repeat(h.level));
    }
  });
});

describe("noteInspector frontmatter parsing and mutations", () => {
  it("parses text, number, boolean, inline list, and block list properties", () => {
    const content = [
      "---",
      'title: "Project: Scription"',
      "draft: true",
      "priority: 3",
      "tags: [rust, notes, 'my tag']",
      "aliases:",
      "  - Main Doc",
      "  - Overview",
      "---",
      "Body text.",
    ].join("\n");

    const parsed = parseFrontmatter(content);
    expect(parsed.hasFrontmatter).toBe(true);
    expect(parsed.properties.map((p) => [p.key, p.kind, p.value])).toEqual([
      ["title", "text", "Project: Scription"],
      ["draft", "boolean", true],
      ["priority", "number", 3],
      ["tags", "list", ["rust", "notes", "my tag"]],
      ["aliases", "list", ["Main Doc", "Overview"]],
    ]);
  });

  it("adds, updates, and removes frontmatter properties while preserving body and comments", () => {
    // Adding first property to a note without frontmatter creates a clean YAML block
    const created = upsertFrontmatterProperty("# Hello\nWorld", "status", "text", "active");
    expect(created).toBe("---\nstatus: active\n---\n\n# Hello\nWorld");

    // Updating existing property patches in-place and preserves comments
    const withComment = "---\n# keep this comment\nstatus: draft\ntags:\n  - a\n---\nBody";
    const updated = upsertFrontmatterProperty(withComment, "status", "text", "done: v1");
    expect(updated).toContain("# keep this comment");
    expect(updated).toContain('status: "done: v1"');
    expect(updated.endsWith("\nBody")).toBe(true);

    // Removing properties cleans up the empty frontmatter block when last property is gone
    const removedOne = removeFrontmatterProperty(created, "status");
    expect(removedOne).toBe("# Hello\nWorld");

    expect(isValidFrontmatterKey("valid_key-1")).toBe(true);
    expect(isValidFrontmatterKey("bad key")).toBe(false);
    expect(isValidFrontmatterKey("")).toBe(false);
  });

  it("ignores unclosed frontmatter markers and horizontal rules wrapping prose", () => {
    const unclosed = "---\ntitle: broken\n# Real Heading";
    expect(parseFrontmatter(unclosed).hasFrontmatter).toBe(false);
    expect(extractMarkdownOutline(unclosed)).toHaveLength(1);

    const hrWrapped = "---\n\n# Real Heading\n\nJust normal prose here.\n\n---";
    expect(parseFrontmatter(hrWrapped).hasFrontmatter).toBe(false);
    expect(extractMarkdownOutline(hrWrapped)).toHaveLength(1);
    expect(computeNoteStats(hrWrapped).words).toBeGreaterThan(0);
  });
});

describe("noteInspector stats", () => {
  it("computes words, characters, lines, and reading time excluding frontmatter", () => {
    const content = "---\ntitle: Secret Meta\ntags: [a, b]\n---\nMerhaba dünya, bugün hava güzel.";
    const stats = computeNoteStats(content);
    expect(stats.words).toBe(5);
    expect(stats.characters).toBe("Merhaba dünya, bugün hava güzel.".length);
    expect(stats.charactersNoSpaces).toBe("Merhabadünya,bugünhavagüzel.".length);
    expect(stats.lines).toBe(5);
    expect(stats.readingMinutes).toBe(1);

    expect(computeNoteStats("")).toEqual({
      words: 0,
      characters: 0,
      charactersNoSpaces: 0,
      lines: 0,
      readingMinutes: 0,
    });
  });
});
