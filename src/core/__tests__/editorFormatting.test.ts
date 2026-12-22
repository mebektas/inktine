import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { findSearchMatches } from "../../editor/inNoteSearch";
import {
  applyInlineFormatToTarget,
  applyInternalLinkToTarget,
  applyLinkFormatToTarget,
  clearFormattingInTarget,
  inspectParagraphState,
  insertCalloutTemplateToTarget,
  insertCodeBlockToTarget,
  insertFootnoteToTarget,
  insertHorizontalRuleToTarget,
  insertMathBlockToTarget,
  insertTableTemplateToTarget,
  setHeadingLevelToTarget,
  toggleListLineToTarget,
  toggleQuoteLineToTarget,
} from "../../editor/formatting";

function createTarget(doc: string, anchor: number, head = anchor, readOnly = false) {
  let state = EditorState.create({
    doc,
    selection: EditorSelection.range(anchor, head),
    extensions: readOnly ? [EditorState.readOnly.of(true)] : [],
  });
  return {
    get state() {
      return state;
    },
    dispatch(tr: ReturnType<EditorState["update"]>) {
      state = tr.state;
    },
  };
}

describe("Markdown editor formatting commands", () => {
  it("wraps and unwraps bold, italic, highlight, and inline code cleanly", () => {
    const target = createTarget("hello world", 0, 5);

    // Wrap "hello" in bold
    expect(applyInlineFormatToTarget(target, "bold")).toBe(true);
    expect(target.state.doc.toString()).toBe("**hello** world");
    expect(target.state.sliceDoc(target.state.selection.main.from, target.state.selection.main.to)).toBe("hello");

    // Toggle bold off (external markers around selection)
    expect(applyInlineFormatToTarget(target, "bold")).toBe(true);
    expect(target.state.doc.toString()).toBe("hello world");

    // Wrap with italic, then toggle off when markers are included in selection
    expect(applyInlineFormatToTarget(target, "italic")).toBe(true);
    expect(target.state.doc.toString()).toBe("*hello* world");
    expect(applyInlineFormatToTarget(target, "italic", { from: 0, to: 7 })).toBe(true);
    expect(target.state.doc.toString()).toBe("hello world");

    // Highlight and inline code
    expect(applyInlineFormatToTarget(target, "highlight")).toBe(true);
    expect(target.state.doc.toString()).toBe("==hello== world");
    expect(applyInlineFormatToTarget(target, "highlight")).toBe(true);
    expect(target.state.doc.toString()).toBe("hello world");

    expect(applyInlineFormatToTarget(target, "code")).toBe(true);
    expect(target.state.doc.toString()).toBe("`hello` world");
  });

  it("does not confuse bold ** markers with single * italic markers", () => {
    // Selection is on "hello" inside "**hello**" -> applying italic wraps inside bold
    const target = createTarget("**hello**", 2, 7);
    expect(applyInlineFormatToTarget(target, "italic")).toBe(true);
    expect(target.state.doc.toString()).toBe("***hello***");

    // Toggling italic again removes only the inner * layer, leaving **hello**
    expect(applyInlineFormatToTarget(target, "italic")).toBe(true);
    expect(target.state.doc.toString()).toBe("**hello**");
  });

  it("inserts marker pairs with cursor centered when selection is empty", () => {
    const target = createTarget("note ", 5);
    expect(applyInlineFormatToTarget(target, "bold")).toBe(true);
    expect(target.state.doc.toString()).toBe("note ****");
    expect(target.state.selection.main.from).toBe(7);
    expect(target.state.selection.main.to).toBe(7);
  });

  it("formats selected words, URLs, and empty selections as Markdown links", () => {
    const wordTarget = createTarget("read docs here", 5, 9);
    expect(applyLinkFormatToTarget(wordTarget)).toBe(true);
    expect(wordTarget.state.doc.toString()).toBe("read [docs](https://) here");
    expect(
      wordTarget.state.sliceDoc(
        wordTarget.state.selection.main.from,
        wordTarget.state.selection.main.to,
      ),
    ).toBe("https://");

    const urlTarget = createTarget("https://example.com", 0, 19);
    expect(applyLinkFormatToTarget(urlTarget)).toBe(true);
    expect(urlTarget.state.doc.toString()).toBe("[link](https://example.com)");
    expect(
      urlTarget.state.sliceDoc(
        urlTarget.state.selection.main.from,
        urlTarget.state.selection.main.to,
      ),
    ).toBe("link");

    const emptyTarget = createTarget("", 0);
    expect(applyLinkFormatToTarget(emptyTarget)).toBe(true);
    expect(emptyTarget.state.doc.toString()).toBe("[link](https://)");
    expect(
      emptyTarget.state.sliceDoc(
        emptyTarget.state.selection.main.from,
        emptyTarget.state.selection.main.to,
      ),
    ).toBe("link");
  });

  it("inserts table and callout templates and respects readOnly state", () => {
    const tableTarget = createTarget("Intro", 5);
    expect(insertTableTemplateToTarget(tableTarget)).toBe(true);
    expect(tableTarget.state.doc.toString()).toContain("| Column 1 | Column 2 |");
    expect(
      tableTarget.state.sliceDoc(
        tableTarget.state.selection.main.from,
        tableTarget.state.selection.main.to,
      ),
    ).toBe("Column 1");

    const calloutTarget = createTarget("", 0);
    expect(insertCalloutTemplateToTarget(calloutTarget)).toBe(true);
    expect(calloutTarget.state.doc.toString()).toBe("> [!NOTE] Title\n> ");
    expect(
      calloutTarget.state.sliceDoc(
        calloutTarget.state.selection.main.from,
        calloutTarget.state.selection.main.to,
      ),
    ).toBe("Title");

    const readOnlyTarget = createTarget("locked", 0, 6, true);
    expect(applyInlineFormatToTarget(readOnlyTarget, "bold")).toBe(false);
    expect(applyLinkFormatToTarget(readOnlyTarget)).toBe(false);
    expect(insertTableTemplateToTarget(readOnlyTarget)).toBe(false);
    expect(insertCalloutTemplateToTarget(readOnlyTarget)).toBe(false);
    expect(readOnlyTarget.state.doc.toString()).toBe("locked");
  });

  it("inserts block templates after the current line without splitting mid-sentence text", () => {
    const midLineTarget = createTarget("Hello world\nNext line", 5);
    expect(insertTableTemplateToTarget(midLineTarget)).toBe(true);
    expect(midLineTarget.state.doc.toString()).toBe(
      "Hello world\n\n| Column 1 | Column 2 |\n| --- | --- |\n|  |  |\n\nNext line",
    );
  });

  it("supports strikethrough, inline math, comments, and clearing nested formatting", () => {
    const target = createTarget("value", 0, 5);
    expect(applyInlineFormatToTarget(target, "strikethrough")).toBe(true);
    expect(target.state.doc.toString()).toBe("~~value~~");
    expect(applyInlineFormatToTarget(target, "strikethrough")).toBe(true);
    expect(target.state.doc.toString()).toBe("value");

    expect(applyInlineFormatToTarget(target, "math")).toBe(true);
    expect(target.state.doc.toString()).toBe("$value$");
    expect(applyInlineFormatToTarget(target, "math")).toBe(true);
    expect(target.state.doc.toString()).toBe("value");

    expect(applyInlineFormatToTarget(target, "comment")).toBe(true);
    expect(target.state.doc.toString()).toBe("%%value%%");

    const messy = createTarget("**bold** ~~strike~~ ==hi== $x$ %%note%% `code`", 0);
    expect(clearFormattingInTarget(messy)).toBe(true);
    expect(messy.state.doc.toString()).toBe("bold strike hi x note code");

    // Formatting keeps inner text selected; Clear Formatting immediately after must unwrap surrounding markers too
    const chained = createTarget("hello world", 0, 5);
    expect(applyInlineFormatToTarget(chained, "bold")).toBe(true);
    expect(applyInlineFormatToTarget(chained, "highlight")).toBe(true);
    expect(chained.state.doc.toString()).toBe("**==hello==** world");
    expect(clearFormattingInTarget(chained)).toBe(true);
    expect(chained.state.doc.toString()).toBe("hello world");
    expect(
      chained.state.sliceDoc(
        chained.state.selection.main.from,
        chained.state.selection.main.to,
      ),
    ).toBe("hello");
  });

  it("inspects and toggles paragraph lists, headings H1-H6 / No Heading, and quotes", () => {
    const target = createTarget("Alpha\nBeta", 0, 10);
    expect(inspectParagraphState(target.state, 0)).toEqual({
      listKind: null,
      headingLevel: 0,
      isQuote: false,
    });

    expect(toggleListLineToTarget(target, "numbered")).toBe(true);
    expect(target.state.doc.toString()).toBe("1. Alpha\n2. Beta");
    expect(inspectParagraphState(target.state, 0).listKind).toBe("numbered");

    expect(toggleListLineToTarget(target, "task", { from: 0, to: 16 })).toBe(true);
    expect(target.state.doc.toString()).toBe("- [ ] Alpha\n- [ ] Beta");
    expect(inspectParagraphState(target.state, 0).listKind).toBe("task");

    // Toggle same list kind off
    expect(toggleListLineToTarget(target, "task", { from: 0, to: 22 })).toBe(true);
    expect(target.state.doc.toString()).toBe("Alpha\nBeta");

    // Heading 2 -> Heading 4 -> No Heading (0)
    const hTarget = createTarget("Section", 0);
    expect(setHeadingLevelToTarget(hTarget, 2)).toBe(true);
    expect(hTarget.state.doc.toString()).toBe("## Section");
    expect(inspectParagraphState(hTarget.state, 0).headingLevel).toBe(2);

    expect(setHeadingLevelToTarget(hTarget, 4)).toBe(true);
    expect(hTarget.state.doc.toString()).toBe("#### Section");
    expect(inspectParagraphState(hTarget.state, 0).headingLevel).toBe(4);

    expect(setHeadingLevelToTarget(hTarget, 0)).toBe(true);
    expect(hTarget.state.doc.toString()).toBe("Section");
    expect(inspectParagraphState(hTarget.state, 0).headingLevel).toBe(0);

    // Quote toggle
    expect(toggleQuoteLineToTarget(hTarget)).toBe(true);
    expect(hTarget.state.doc.toString()).toBe("> Section");
    expect(inspectParagraphState(hTarget.state, 0).isQuote).toBe(true);
    expect(toggleQuoteLineToTarget(hTarget)).toBe(true);
    expect(hTarget.state.doc.toString()).toBe("Section");
  });

  it("inserts auto-numbered footnotes, hr, code/math blocks, and internal links", () => {
    const fnTarget = createTarget("Claim[^1] and second.\n\n[^1]: First", 20);
    expect(insertFootnoteToTarget(fnTarget)).toBe(true);
    expect(fnTarget.state.doc.toString()).toBe(
      "Claim[^1] and second[^2].\n\n[^1]: First\n\n[^2]: ",
    );

    const hrTarget = createTarget("", 0);
    expect(insertHorizontalRuleToTarget(hrTarget)).toBe(true);
    expect(hrTarget.state.doc.toString()).toBe("---\n");

    const codeTarget = createTarget("", 0);
    expect(insertCodeBlockToTarget(codeTarget)).toBe(true);
    expect(codeTarget.state.doc.toString()).toBe("```\n\n```\n");
    expect(codeTarget.state.selection.main.from).toBe(3);

    const mathTarget = createTarget("", 0);
    expect(insertMathBlockToTarget(mathTarget)).toBe(true);
    expect(mathTarget.state.doc.toString()).toBe("$$\n\n$$\n");
    expect(mathTarget.state.selection.main.from).toBe(3);

    const linkTarget = createTarget("Roadmap", 0, 7);
    expect(applyInternalLinkToTarget(linkTarget)).toBe(true);
    expect(linkTarget.state.doc.toString()).toBe("[[Roadmap]]");

    // Footnote at EOF after trailing blank lines must still separate reference from definition
    const eofFnTarget = createTarget("Line\n\n", 6);
    expect(insertFootnoteToTarget(eofFnTarget)).toBe(true);
    expect(eofFnTarget.state.doc.toString()).toBe("Line\n\n[^1]\n\n[^1]: ");

    // Applying Heading on a list replaces the list marker; on a quote preserves `> `
    const listHeadingTarget = createTarget("- item", 0);
    expect(setHeadingLevelToTarget(listHeadingTarget, 2)).toBe(true);
    expect(listHeadingTarget.state.doc.toString()).toBe("## item");

    const quoteHeadingTarget = createTarget("> quoted", 0);
    expect(setHeadingLevelToTarget(quoteHeadingTarget, 2)).toBe(true);
    expect(quoteHeadingTarget.state.doc.toString()).toBe("> ## quoted");
    expect(setHeadingLevelToTarget(quoteHeadingTarget, 0)).toBe(true);
    expect(quoteHeadingTarget.state.doc.toString()).toBe("> quoted");

    // Currency amounts like "$10 and $20" are not stripped as inline math
    const currencyTarget = createTarget("Costs $10 and $20 today", 0);
    expect(clearFormattingInTarget(currencyTarget)).toBe(false);
    expect(currencyTarget.state.doc.toString()).toBe("Costs $10 and $20 today");
  });

  it("finds in-note matches with case sensitivity, regex, and invalid-regex safety", () => {
    const text = "Scription scription SCRIPTION 2026";
    expect(
      findSearchMatches(text, "scription", { caseSensitive: false, useRegex: false }),
    ).toEqual({
      matches: [
        { from: 0, to: 9 },
        { from: 10, to: 19 },
        { from: 20, to: 29 },
      ],
      error: null,
    });

    expect(
      findSearchMatches(text, "Scription", { caseSensitive: true, useRegex: false })
        .matches,
    ).toEqual([{ from: 0, to: 9 }]);

    expect(
      findSearchMatches(text, "\\d+", { caseSensitive: false, useRegex: true })
        .matches,
    ).toEqual([{ from: 30, to: 34 }]);

    const bad = findSearchMatches(text, "[unclosed", {
      caseSensitive: false,
      useRegex: true,
    });
    expect(bad.matches).toEqual([]);
    expect(bad.error).not.toBeNull();
  });
});
