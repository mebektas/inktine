import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import {
  buildAutoPairBackspaceTransaction,
  buildTypingHelperTransaction,
} from "../../editor/typingHelpers";
import {
  DEFAULT_EDITOR_LINE_HEIGHT,
  DEFAULT_EDITOR_SETTINGS,
  MAX_EDITOR_LINE_HEIGHT,
  MAX_EDITOR_TAB_SIZE,
  MIN_EDITOR_LINE_HEIGHT,
  MIN_EDITOR_TAB_SIZE,
  sanitizeEditorFontFamily,
  sanitizeEditorLineHeight,
  sanitizeEditorSettings,
  sanitizeEditorTabSize,
} from "../editorSettings";
import { filterSettingsCatalog } from "../settingsCatalog";
import { sanitizeDarkSurface } from "../themeEngine";

describe("EditorSettings sanitization and DarkSurface", () => {
  it("sanitizes font family, line height, tab size, and rejects CSS injection", () => {
    expect(sanitizeEditorFontFamily("  Inter  ")).toBe("Inter");
    expect(sanitizeEditorFontFamily("Inter; } body { display: none")).toBe("");
    expect(sanitizeEditorFontFamily('Bad "Font"')).toBe("");
    expect(sanitizeEditorFontFamily("Line\nBreak")).toBe("");

    expect(sanitizeEditorLineHeight(1.75)).toBe(1.75);
    expect(sanitizeEditorLineHeight(9.9)).toBe(MAX_EDITOR_LINE_HEIGHT);
    expect(sanitizeEditorLineHeight(0.5)).toBe(MIN_EDITOR_LINE_HEIGHT);
    expect(sanitizeEditorLineHeight(Number.NaN)).toBe(DEFAULT_EDITOR_LINE_HEIGHT);

    expect(sanitizeEditorTabSize(4)).toBe(4);
    expect(sanitizeEditorTabSize(99)).toBe(MAX_EDITOR_TAB_SIZE);
    expect(sanitizeEditorTabSize(0)).toBe(MIN_EDITOR_TAB_SIZE);

    expect(sanitizeEditorSettings(undefined)).toEqual(DEFAULT_EDITOR_SETTINGS);
    expect(sanitizeDarkSurface("midnight")).toBe("midnight");
    expect(sanitizeDarkSurface("slate")).toBe("slate");
    expect(sanitizeDarkSurface("unknown")).toBe("classic");
  });

  it("exposes all Editor and Dark Surface settings in settingsCatalog search", () => {
    expect(
      filterSettingsCatalog("readable width").some(
        (e) => e.settingId === "editor.readableLineWidth",
      ),
    ).toBe(true);
    expect(
      filterSettingsCatalog("auto-pair brackets").some(
        (e) => e.settingId === "editor.autoPairBrackets",
      ),
    ).toBe(true);
    expect(
      filterSettingsCatalog("midnight slate").some(
        (e) => e.settingId === "appearance.darkSurface",
      ),
    ).toBe(true);
  });
});

describe("CodeMirror typing helpers (auto-pair brackets & selection wrapping)", () => {
  it("wraps non-empty selections with markdown and bracket delimiters", () => {
    const state = EditorState.create({
      doc: "hello world",
      selection: EditorSelection.range(0, 5),
    });

    const starTr = buildTypingHelperTransaction(state, 0, 5, "*", {
      autoPairBrackets: false,
      wrapSelection: true,
    });
    expect(starTr).not.toBeNull();
    expect(starTr?.state.doc.toString()).toBe("*hello* world");
    expect(starTr?.state.selection.main.from).toBe(1);
    expect(starTr?.state.selection.main.to).toBe(6);

    // Typing `*` a second time wraps again into `**hello**`
    const doubleStarTr = buildTypingHelperTransaction(
      starTr!.state,
      1,
      6,
      "*",
      { autoPairBrackets: false, wrapSelection: true },
    );
    expect(doubleStarTr?.state.doc.toString()).toBe("**hello** world");

    // Parentheses wrap selection with matching closing delimiter
    const parenTr = buildTypingHelperTransaction(state, 0, 5, "(", {
      autoPairBrackets: false,
      wrapSelection: true,
    });
    expect(parenTr?.state.doc.toString()).toBe("(hello) world");

    // Disabled wrapSelection returns null (lets normal typing replace selection)
    expect(
      buildTypingHelperTransaction(state, 0, 5, "*", {
        autoPairBrackets: true,
        wrapSelection: false,
      }),
    ).toBeNull();
  });

  it("auto-pairs brackets/quotes on collapsed cursor and skips over closing delimiters", () => {
    const state = EditorState.create({
      doc: "call ",
      selection: EditorSelection.cursor(5),
    });

    const openTr = buildTypingHelperTransaction(state, 5, 5, "(", {
      autoPairBrackets: true,
      wrapSelection: false,
    });
    expect(openTr?.state.doc.toString()).toBe("call ()");
    expect(openTr?.state.selection.main.from).toBe(6);

    // Typing `)` right before the auto-inserted `)` skips over it instead of doubling
    const skipTr = buildTypingHelperTransaction(openTr!.state, 6, 6, ")", {
      autoPairBrackets: true,
      wrapSelection: false,
    });
    expect(skipTr?.state.doc.toString()).toBe("call ()");
    expect(skipTr?.state.selection.main.from).toBe(7);

    // Apostrophe after a word character (`don't`) must NOT auto-pair
    const wordState = EditorState.create({
      doc: "don",
      selection: EditorSelection.cursor(3),
    });
    expect(
      buildTypingHelperTransaction(wordState, 3, 3, "'", {
        autoPairBrackets: true,
        wrapSelection: true,
      }),
    ).toBeNull();
    // Typing three backticks in a row (` ``` `) must not leave a stray 4th backtick
    const emptyDoc = EditorState.create({
      doc: "",
      selection: EditorSelection.cursor(0),
    });
    const firstTick = buildTypingHelperTransaction(emptyDoc, 0, 0, "`", {
      autoPairBrackets: true,
      wrapSelection: true,
    });
    expect(firstTick?.state.doc.toString()).toBe("``");
    expect(firstTick?.state.selection.main.from).toBe(1);

    const secondTick = buildTypingHelperTransaction(firstTick!.state, 1, 1, "`", {
      autoPairBrackets: true,
      wrapSelection: true,
    });
    expect(secondTick?.state.doc.toString()).toBe("``");
    expect(secondTick?.state.selection.main.from).toBe(2);

    const thirdTick = buildTypingHelperTransaction(secondTick!.state, 2, 2, "`", {
      autoPairBrackets: true,
      wrapSelection: true,
    });
    expect(thirdTick).toBeNull();
  });

  it("deletes both delimiters on Backspace inside empty auto-pairs", () => {
    const parenState = EditorState.create({
      doc: "a()b",
      selection: EditorSelection.cursor(2),
    });
    const parenTr = buildAutoPairBackspaceTransaction(parenState, {
      autoPairBrackets: true,
      wrapSelection: true,
    });
    expect(parenTr?.state.doc.toString()).toBe("ab");
    expect(parenTr?.state.selection.main.from).toBe(1);

    const quoteState = EditorState.create({
      doc: '""',
      selection: EditorSelection.cursor(1),
    });
    const quoteTr = buildAutoPairBackspaceTransaction(quoteState, {
      autoPairBrackets: true,
      wrapSelection: true,
    });
    expect(quoteTr?.state.doc.toString()).toBe("");
    expect(quoteTr?.state.selection.main.from).toBe(0);

    // Does nothing when autoPairBrackets is disabled or characters do not match
    expect(
      buildAutoPairBackspaceTransaction(parenState, {
        autoPairBrackets: false,
        wrapSelection: true,
      }),
    ).toBeNull();
    const mismatchState = EditorState.create({
      doc: "(x)",
      selection: EditorSelection.cursor(2),
    });
    expect(
      buildAutoPairBackspaceTransaction(mismatchState, {
        autoPairBrackets: true,
        wrapSelection: true,
      }),
    ).toBeNull();
  });
});
