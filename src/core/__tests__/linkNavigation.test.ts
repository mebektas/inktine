import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import {
  classifyLinkTarget,
  extractLinkSpanAtPos,
  extractLinkTargetAtPos,
  resolveRelativeVaultLink,
} from "../../editor/linkNavigation";
import { createMarkdownExtensionBundle } from "../../editor/markdownExtensions";

function makeMarkdownState(doc: string): EditorState {
  const { extensions } = createMarkdownExtensionBundle({ mode: "live" });
  const state = EditorState.create({ doc, extensions });
  ensureSyntaxTree(state, doc.length, 500);
  return state;
}

describe("editor link navigation", () => {
  it("extracts URLs from inline links, autolinks, and bare URLs while ignoring bare [text] and code", () => {
    const doc = [
      'Check [Docs](https://example.com/guide "Guide") now.',
      "Plain [brackets] are not links.",
      "Autolink <https://scription.dev> and bare https://example.org/a(b).",
      "Inline code `https://ignored.dev` should not match.",
    ].join("\n");
    const state = makeMarkdownState(doc);

    expect(extractLinkTargetAtPos(state, doc.indexOf("Docs") + 2)).toBe(
      "https://example.com/guide",
    );
    const docsSpan = extractLinkSpanAtPos(state, doc.indexOf("Docs") + 2);
    expect(docsSpan).toEqual({
      target: "https://example.com/guide",
      from: doc.indexOf("[Docs]"),
      to: doc.indexOf('")') + 2,
    });
    // Clicking on the URL segment inside `[Docs](url)` must still return the full Link span
    const urlSegmentSpan = extractLinkSpanAtPos(
      state,
      doc.indexOf("example.com/guide") + 4,
    );
    expect(urlSegmentSpan).toEqual(docsSpan);

    // Balanced parentheses in URLs and wrapped `(https://...)` URLs
    const parenDoc =
      "See (https://example.org/x) and https://en.wikipedia.org/wiki/Rust_(lang)";
    const parenState = makeMarkdownState(parenDoc);
    expect(
      extractLinkTargetAtPos(parenState, parenDoc.indexOf("example.org") + 3),
    ).toBe("https://example.org/x");
    expect(
      extractLinkTargetAtPos(parenState, parenDoc.indexOf("wikipedia.org") + 3),
    ).toBe("https://en.wikipedia.org/wiki/Rust_(lang)");
    expect(extractLinkTargetAtPos(state, doc.indexOf("brackets") + 2)).toBeNull();
    expect(extractLinkTargetAtPos(state, doc.indexOf("scription.dev") + 2)).toBe(
      "https://scription.dev",
    );
    expect(extractLinkTargetAtPos(state, doc.indexOf("example.org") + 3)).toBe(
      "https://example.org/a(b)",
    );
    expect(
      extractLinkTargetAtPos(state, doc.indexOf("ignored.dev") + 3),
    ).toBeNull();
  });

  it("classifies external vs relative vault links and rejects unsafe schemes or traversal", () => {
    expect(classifyLinkTarget("https://example.com", "notes/a.md")).toEqual({
      kind: "external",
      url: "https://example.com",
    });
    expect(classifyLinkTarget("www.example.com", "notes/a.md")).toEqual({
      kind: "external",
      url: "https://www.example.com",
    });
    expect(classifyLinkTarget("mailto:team@example.com", "notes/a.md")).toEqual({
      kind: "external",
      url: "mailto:team@example.com",
    });
    expect(classifyLinkTarget("javascript:alert(1)", "notes/a.md")).toBeNull();
    expect(classifyLinkTarget("file:///etc/passwd", "notes/a.md")).toBeNull();

    expect(resolveRelativeVaultLink("./sub/b.md#intro", "notes/a.md")).toBe(
      "notes/sub/b.md",
    );
    expect(resolveRelativeVaultLink("../root.md", "notes/a.md")).toBe("root.md");
    expect(resolveRelativeVaultLink("../../escape.md", "notes/a.md")).toBeNull();
    expect(resolveRelativeVaultLink(".scription/settings.json", "a.md")).toBeNull();
    expect(classifyLinkTarget("other%20note.md", "docs/index.md")).toEqual({
      kind: "relative",
      relativePath: "docs/other note.md",
    });
  });
});
