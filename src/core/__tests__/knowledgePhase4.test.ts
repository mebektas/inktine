import { describe, expect, it } from "vitest";
import { findInlineTagsInLine } from "../../editor/inlineTags";
import {
  buildNewNotePathForWikilink,
  findWikilinksInLine,
  isCaretStrictlyInsideRange,
  parseWikilinkInner,
  resolveWikilinkTarget,
} from "../../editor/wikilinks";
import {
  createGraphSimulation,
  findNodeAtWorldPoint,
  stepGraphSimulation,
} from "../graphSimulation";

describe("Phase 4 wikilinks parser and resolver", () => {
  it("parses targets, headings, aliases, and skips embeds and inline code", () => {
    const line =
      "See [[Alpha]], [[notes/Beta#Intro|Custom]], `[[Code]]`, ![[pic.png]], and [[#Local]].";
    const matches = findWikilinksInLine(line, 100);
    expect(matches).toHaveLength(3);
    expect(matches[0]).toMatchObject({
      target: "Alpha",
      heading: null,
      alias: null,
      displayLabel: "Alpha",
    });
    expect(matches[1]).toMatchObject({
      target: "notes/Beta",
      heading: "Intro",
      alias: "Custom",
      displayLabel: "Custom",
    });
    expect(matches[2]).toMatchObject({
      target: "",
      heading: "Local",
      alias: null,
      displayLabel: "#Local",
    });
    expect(parseWikilinkInner("   ")).toBeNull();
  });

  it("resolves same-folder stem collisions deterministically and computes new note paths", () => {
    const candidates = [
      { relativePath: "work/spec.md", stem: "spec", headings: ["Overview"] },
      { relativePath: "personal/spec.md", stem: "spec", headings: ["Ideas"] },
      { relativePath: "README.md", stem: "README", headings: [] },
    ];

    expect(resolveWikilinkTarget("spec", "work/index.md", candidates)).toBe(
      "work/spec.md",
    );
    expect(resolveWikilinkTarget("spec", "personal/log.md", candidates)).toBe(
      "personal/spec.md",
    );
    expect(
      resolveWikilinkTarget("personal/spec", "work/index.md", candidates),
    ).toBe("personal/spec.md");
    expect(resolveWikilinkTarget("Missing", "work/index.md", candidates)).toBeNull();

    expect(buildNewNotePathForWikilink("New Idea", "work/index.md", "md")).toBe(
      "work/New Idea.md",
    );
    expect(
      buildNewNotePathForWikilink("archive/2026", "work/index.md", "md"),
    ).toBe("archive/2026.md");
    expect(buildNewNotePathForWikilink("../escape", "work/index.md", "md")).toBeNull();

    // Boundary check: caret sitting right before `[[` or right after `]]` is NOT inside the link.
    expect(isCaretStrictlyInsideRange(10, 10, 10, 20)).toBe(false);
    expect(isCaretStrictlyInsideRange(20, 20, 10, 20)).toBe(false);
    expect(isCaretStrictlyInsideRange(15, 15, 10, 20)).toBe(true);
    expect(isCaretStrictlyInsideRange(12, 18, 10, 20)).toBe(true);
  });
});

describe("Phase 4 graph simulation", () => {
  it("initializes deterministically, converges to rest, and hit-tests nodes", () => {
    const sim = createGraphSimulation({
      nodes: [
        {
          id: "Alpha.md",
          label: "Alpha",
          exists: true,
          degree: 1,
          tags: ["work"],
          isCenter: true,
        },
        {
          id: "Beta.md",
          label: "Beta",
          exists: true,
          degree: 1,
          tags: [],
          isCenter: false,
        },
      ],
      edges: [{ source: "Alpha.md", target: "Beta.md" }],
    });

    expect(sim.nodes).toHaveLength(2);
    expect(sim.edges).toHaveLength(1);
    expect(sim.neighborsById.get("Alpha.md")?.has("Beta.md")).toBe(true);

    let running = true;
    let ticks = 0;
    while (running && ticks < 1000) {
      running = stepGraphSimulation(sim);
      ticks += 1;
    }
    expect(running).toBe(false);
    expect(ticks).toBeGreaterThan(10);

    const alpha = sim.nodes[0];
    expect(findNodeAtWorldPoint(sim, alpha.x, alpha.y)?.id).toBe("Alpha.md");
    expect(findNodeAtWorldPoint(sim, 99999, 99999)).toBeNull();
  });
});

describe("Phase 4 inline #tag highlighting", () => {
  it("matches valid inline tags including Turkish/nested tags and ignores headings, code, URLs, and numbers", () => {
    expect(findInlineTagsInLine("# Heading with #tag", 0)).toEqual([]);
    const found = findInlineTagsInLine(
      "Note #rust #proje/scription #türkçe_not `#code` https://a.dev/#frag #2026",
      10,
    );
    expect(found.map((m) => m.tag)).toEqual([
      "rust",
      "proje/scription",
      "türkçe_not",
    ]);
    expect(found[0]).toMatchObject({ raw: "#rust", from: 15, to: 20 });
  });
});
