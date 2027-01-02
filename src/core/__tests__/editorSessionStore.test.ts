import { undoDepth } from "@codemirror/commands";
import { insertNewlineContinueMarkup } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import {
  buildFrontmatterDecorations,
  setFrontmatterExpandedEffect,
} from "../../editor/frontmatterWidget";
import {
  buildMarkdownDecorationsFromState,
  parseCalloutHeader,
} from "../../editor/livePreview";
import {
  createMarkdownExtensionBundle,
  handleBlockquoteEnter,
} from "../../editor/markdownExtensions";
import {
  buildTableDecorations,
  parseMarkdownTable,
  setRawTableRangeEffect,
} from "../../editor/tableWidget";
import {
  composeRenamedNoteFileName,
  splitNoteTitleAndExtension,
} from "../../lib/relativePath";
import { EditorSessionStore } from "../editorSessionStore";
import { EventBus, type InktineEvents } from "../eventBus";
import { UnifiedUndoManager } from "../unifiedUndoManager";

describe("EditorSessionStore & CodeMirror UnifiedUndo integration", () => {
  it("preserves CodeMirror history across tab remounts (StateEffect.reconfigure)", () => {
    const bus = new EventBus<InktineEvents>();
    const store = new EditorSessionStore(bus);
    const bundle1 = createMarkdownExtensionBundle();

    const s0 = store.getOrCreateState("notes/a.md", "Hello", bundle1.extensions);
    const s1 = s0.update({
      changes: { from: 5, to: 5, insert: " World" },
      userEvent: "input.type",
    }).state;
    store.saveState("notes/a.md", s1);
    expect(undoDepth(s1)).toBe(1);

    // Simulate unmounting and remounting the tab with a fresh extension bundle
    const bundle2 = createMarkdownExtensionBundle();
    const restored = store.getOrCreateState(
      "notes/a.md",
      "Hello World",
      bundle2.extensions,
    );
    expect(restored.doc.toString()).toBe("Hello World");
    expect(undoDepth(restored)).toBe(1);
  });

  it("interleaves CodeMirror edits with UnifiedUndoManager chronologically", async () => {
    const bus = new EventBus<InktineEvents>();
    const store = new EditorSessionStore(bus);
    const revealed: string[] = [];
    const undoManager = new UnifiedUndoManager({
      onRevealResource: (path) => {
        revealed.push(path);
      },
    });

    const syncedHistory: { path: string; content: string }[] = [];
    const syncContent = (path: string, content: string) => {
      syncedHistory.push({ path, content });
    };

    const { extensions } = createMarkdownExtensionBundle();
    const s0 = store.getOrCreateState("notes/todo.md", "Line 1", extensions);
    const s1 = s0.update({
      changes: { from: 6, to: 6, insert: "\nLine 2" },
      userEvent: "input.type",
    }).state;
    store.saveState("notes/todo.md", s1);

    expect(undoDepth(s1)).toBeGreaterThan(undoDepth(s0));
    undoManager.pushExternalStep({
      scope: "vault",
      label: "Edit todo.md",
      revealResourcePath: "notes/todo.md",
      undo: () => {
        store.undoDocument("notes/todo.md", syncContent);
      },
      redo: () => {
        store.redoDocument("notes/todo.md", syncContent);
      },
    });

    // Interleave a non-editor vault step
    let flag = false;
    undoManager.pushStep({
      scope: "vault",
      label: "Toggle bookmark",
      undo: () => {
        flag = false;
      },
      redo: () => {
        flag = true;
      },
    });
    flag = true;

    // First undo reverses bookmark, not the note
    expect(await undoManager.undo()).toBe(true);
    expect(flag).toBe(false);
    expect(store.getState("notes/todo.md")?.doc.toString()).toBe("Line 1\nLine 2");

    // Second undo reveals and reverses the CodeMirror edit
    expect(await undoManager.undo()).toBe(true);
    expect(revealed).toEqual(["notes/todo.md"]);
    expect(store.getState("notes/todo.md")?.doc.toString()).toBe("Line 1");
    expect(syncedHistory[syncedHistory.length - 1]).toEqual({
      path: "notes/todo.md",
      content: "Line 1",
    });

    // Redo restores the CodeMirror edit
    expect(await undoManager.redo()).toBe(true);
    expect(store.getState("notes/todo.md")?.doc.toString()).toBe("Line 1\nLine 2");
  });

  it("remaps cached states on file:moved and clears on file:deleted and vault switch", () => {
    const bus = new EventBus<InktineEvents>();
    const store = new EditorSessionStore(bus);
    const { extensions } = createMarkdownExtensionBundle();

    store.getOrCreateState("folder/note.md", "Alpha", extensions);
    store.getOrCreateState("other.md", "Beta", extensions);

    bus.emit("file:moved", { fromPath: "folder", toPath: "archive" });
    expect(store.getState("folder/note.md")).toBeUndefined();
    expect(store.getState("archive/note.md")?.doc.toString()).toBe("Alpha");

    bus.emit("file:deleted", { relativePath: "archive/note.md" });
    expect(store.getState("archive/note.md")).toBeUndefined();
    expect(store.getState("other.md")?.doc.toString()).toBe("Beta");

    bus.emit("vault:closed", {});
    expect(store.getState("other.md")).toBeUndefined();
  });

  it("continues bullet and numbered lists on Enter via markdownKeymap", () => {
    const { extensions } = createMarkdownExtensionBundle({ mode: "live" });

    let bulletState = EditorState.create({
      doc: "- first item",
      selection: { anchor: 12 },
      extensions,
    });
    const bulletHandled = insertNewlineContinueMarkup({
      state: bulletState,
      dispatch: (tr) => {
        bulletState = tr.state;
      },
    });
    expect(bulletHandled).toBe(true);
    expect(bulletState.doc.toString()).toBe("- first item\n- ");

    let numberedState = EditorState.create({
      doc: "1. first step",
      selection: { anchor: 13 },
      extensions,
    });
    const numberedHandled = insertNewlineContinueMarkup({
      state: numberedState,
      dispatch: (tr) => {
        numberedState = tr.state;
      },
    });
    expect(numberedHandled).toBe(true);
    expect(numberedState.doc.toString()).toBe("1. first step\n2. ");
  });

  it("enforces readOnly in reading mode while keeping live and source editable", () => {
    const liveBundle = createMarkdownExtensionBundle({ mode: "live" });
    const sourceBundle = createMarkdownExtensionBundle({ mode: "source" });
    const readingBundle = createMarkdownExtensionBundle({ mode: "reading" });

    const liveState = EditorState.create({ doc: "# Hi", extensions: liveBundle.extensions });
    const sourceState = EditorState.create({ doc: "# Hi", extensions: sourceBundle.extensions });
    const readingState = EditorState.create({ doc: "# Hi", extensions: readingBundle.extensions });

    expect(liveState.readOnly).toBe(false);
    expect(sourceState.readOnly).toBe(false);
    expect(readingState.readOnly).toBe(true);
  });

  it("hides inline formatting marks at token level rather than whole-line level", () => {
    const doc = "**bold** normal *italic*";
    const { extensions } = createMarkdownExtensionBundle({ mode: "live" });

    // Cursor inside "bold" -> bold marks stay visible, italic marks on same line hide
    const stateOnBold = EditorState.create({
      doc,
      selection: { anchor: 4 },
      extensions,
    });
    ensureSyntaxTree(stateOnBold, doc.length, 500);
    const decosOnBold = buildMarkdownDecorationsFromState(
      stateOnBold,
      [{ from: 0, to: doc.length }],
      "live",
    );
    const hiddenOnBold: [number, number][] = [];
    decosOnBold.between(0, doc.length, (from, to) => {
      if (to > from) {
        hiddenOnBold.push([from, to]);
      }
    });
    expect(hiddenOnBold).toEqual([
      [16, 17],
      [23, 24],
    ]);

    // Cursor on "normal" -> both bold and italic marks hide immediately
    const stateOnNormal = stateOnBold.update({
      selection: { anchor: 11 },
    }).state;
    const decosOnNormal = buildMarkdownDecorationsFromState(
      stateOnNormal,
      [{ from: 0, to: doc.length }],
      "live",
    );
    const hiddenOnNormal: [number, number][] = [];
    decosOnNormal.between(0, doc.length, (from, to) => {
      if (to > from) {
        hiddenOnNormal.push([from, to]);
      }
    });
    expect(hiddenOnNormal).toEqual([
      [0, 2],
      [6, 8],
      [16, 17],
      [23, 24],
    ]);
  });

  it("renders task checkbox widget and isolates fenced code blocks from following paragraphs", () => {
    const doc = "- [ ] buy milk\n\n```ts\nconst x = 1;\n```\n\n**after**";
    const { extensions } = createMarkdownExtensionBundle({ mode: "live" });
    const state = EditorState.create({
      doc,
      selection: { anchor: 10 }, // inside "buy milk", after "- [ ]"
      extensions,
    });
    ensureSyntaxTree(state, doc.length, 500);

    const decos = buildMarkdownDecorationsFromState(
      state,
      [{ from: 0, to: doc.length }],
      "live",
    );
    const ranges: [number, number][] = [];
    decos.between(0, doc.length, (from, to) => {
      if (to > from) {
        ranges.push([from, to]);
      }
    });

    // `- [ ]` (0..5) replaced with checkbox widget, and `**after**` marks hidden cleanly
    const afterStart = doc.indexOf("**after**");
    expect(ranges).toContainEqual([0, 5]);
    expect(ranges).toContainEqual([afterStart, afterStart + 2]);
    expect(ranges).toContainEqual([afterStart + 7, afterStart + 9]);
  });

  it("includes trailing empty line inside an unclosed fenced code block and exits once closed", () => {
    const { extensions } = createMarkdownExtensionBundle({ mode: "live" });

    const openDoc = "```py\n";
    const openState = EditorState.create({
      doc: openDoc,
      selection: { anchor: openDoc.length },
      extensions,
    });
    ensureSyntaxTree(openState, openDoc.length, 500);
    const openDecos = buildMarkdownDecorationsFromState(
      openState,
      [{ from: 0, to: openDoc.length }],
      "live",
    );
    const openLineStarts: number[] = [];
    openDecos.between(0, openDoc.length, (from, to) => {
      if (from === to) {
        openLineStarts.push(from);
      }
    });
    // Both line 1 (offset 0) and trailing empty line 2 (offset 6) are styled as code block
    expect(openLineStarts).toContain(0);
    expect(openLineStarts).toContain(6);

    const closedDoc = "```py\nprint(1)\n```\n";
    const closedState = EditorState.create({
      doc: closedDoc,
      selection: { anchor: closedDoc.length },
      extensions,
    });
    ensureSyntaxTree(closedState, closedDoc.length, 500);
    const closedDecos = buildMarkdownDecorationsFromState(
      closedState,
      [{ from: 0, to: closedDoc.length }],
      "live",
    );
    const closedLineStarts: number[] = [];
    closedDecos.between(0, closedDoc.length, (from, to, deco) => {
      if (
        from === to &&
        typeof deco.spec.class === "string" &&
        deco.spec.class.includes("cm-lp-codeblock-line")
      ) {
        closedLineStarts.push(from);
      }
    });
    // Lines 1..3 (0, 6, 15) are in the block; line 4 (offset 19) is outside
    expect(closedLineStarts).toEqual([0, 6, 15]);
    expect(closedLineStarts).not.toContain(19);
  });

  it("awaits async onRevealResource before running step.undo on closed notes", async () => {
    const order: string[] = [];
    const undoManager = new UnifiedUndoManager({
      onRevealResource: async (path) => {
        order.push(`reveal:start:${path}`);
        await new Promise((resolve) => setTimeout(resolve, 10));
        order.push(`reveal:done:${path}`);
      },
    });

    undoManager.pushExternalStep({
      scope: "vault",
      label: "Edit closed.md",
      revealResourcePath: "closed.md",
      undo: () => {
        order.push("undo:run");
      },
      redo: () => {
        order.push("redo:run");
      },
    });

    expect(await undoManager.undo()).toBe(true);
    expect(order).toEqual([
      "reveal:start:closed.md",
      "reveal:done:closed.md",
      "undo:run",
    ]);
  });

  it("persists per-note editor modes independently and remaps them on move/delete", () => {
    const bus = new EventBus<InktineEvents>();
    const store = new EditorSessionStore(bus);

    expect(store.getMode("a.md")).toBe("live");
    store.setMode("a.md", "reading");
    expect(store.getMode("a.md")).toBe("reading");
    expect(store.getMode("b.md")).toBe("live");

    bus.emit("file:moved", { fromPath: "a.md", toPath: "archive/a.md" });
    expect(store.getMode("a.md")).toBe("live");
    expect(store.getMode("archive/a.md")).toBe("reading");

    bus.emit("file:deleted", { relativePath: "archive/a.md" });
    expect(store.getMode("archive/a.md")).toBe("live");
  });

  it("handles Setext headings, nested blockquotes, titled links, and single-line fences cleanly", () => {
    const doc = [
      "Setext Title",
      "---",
      "",
      "> > nested quote",
      "",
      '[Docs](https://example.com "guide")',
      "",
      "```py",
    ].join("\n");
    const { extensions } = createMarkdownExtensionBundle({ mode: "live" });
    const state = EditorState.create({
      doc,
      selection: { anchor: 0 },
      extensions,
    });
    ensureSyntaxTree(state, doc.length, 500);

    const decos = buildMarkdownDecorationsFromState(
      state,
      [{ from: 0, to: doc.length }],
      "live",
    );

    const hiddenRanges: [number, number][] = [];
    const lineClassesByOffset = new Map<number, string[]>();
    decos.between(0, doc.length, (from, to, value) => {
      if (from === to) {
        const cls = (value.spec as { class?: string }).class;
        if (cls) {
          const list = lineClassesByOffset.get(from) ?? [];
          list.push(cls);
          lineClassesByOffset.set(from, list);
        }
      } else {
        hiddenRanges.push([from, to]);
      }
    });

    // Setext `---` mark (offsets 13..16) must NOT be hidden as an ATX HeaderMark
    expect(hiddenRanges).not.toContainEqual([13, 16]);

    // Nested blockquote line gets quoteLineDeco only once
    const quoteLineOffset = doc.indexOf("> > nested quote");
    expect(lineClassesByOffset.get(quoteLineOffset)).toEqual([
      "cm-lp-quote-line",
    ]);

    // Titled link `[Docs](https://example.com "guide")` hides `[` and `](...)`
    const linkStart = doc.indexOf("[Docs]");
    const linkEnd = linkStart + '[Docs](https://example.com "guide")'.length;
    expect(hiddenRanges).toContainEqual([linkStart, linkStart + 1]);
    expect(hiddenRanges).toContainEqual([linkStart + 5, linkEnd]);

    // Single-line fence gets both first and last border/radius classes
    const fenceOffset = doc.indexOf("```py");
    expect(lineClassesByOffset.get(fenceOffset)).toEqual([
      "cm-lp-codeblock-line cm-lp-codeblock-first cm-lp-codeblock-last",
    ]);
  });

  it("splits and recomposes inline note titles while preserving extensions", () => {
    expect(splitNoteTitleAndExtension("notes/2026-12-13.md")).toEqual({
      title: "2026-12-13",
      extension: ".md",
    });
    expect(splitNoteTitleAndExtension("notes/v0.3.0.md")).toEqual({
      title: "v0.3.0",
      extension: ".md",
    });
    expect(splitNoteTitleAndExtension("README")).toEqual({
      title: "README",
      extension: "",
    });

    expect(composeRenamedNoteFileName("notes/2026-12-13.md", "Project Plan")).toBe(
      "Project Plan.md",
    );
    expect(
      composeRenamedNoteFileName("notes/2026-12-13.md", "Project Plan.md"),
    ).toBe("Project Plan.md");
    expect(composeRenamedNoteFileName("README", "CHANGELOG")).toBe("CHANGELOG");
    expect(composeRenamedNoteFileName("notes/a.md", "   ")).toBeNull();
    expect(composeRenamedNoteFileName("notes/a.md", ".md")).toBeNull();
    expect(composeRenamedNoteFileName("notes/a.md", "sub/name")).toBeNull();
  });

  it("parses Markdown tables with alignments and escaped pipes and toggles preview by cursor", () => {
    const tableRaw = [
      "| Name | Status | Score |",
      "| :--- | :---: | ---: |",
      "| Alpha \\| One | **OK** | 95 |",
      "| Beta | `WIP` | 80 |",
    ].join("\n");

    const parsed = parseMarkdownTable(tableRaw);
    expect(parsed).toEqual({
      headers: ["Name", "Status", "Score"],
      alignments: ["left", "center", "right"],
      rows: [
        ["Alpha | One", "**OK**", "95"],
        ["Beta", "`WIP`", "80"],
      ],
    });

    const doc = `${tableRaw}\n\nParagraph below`;
    const { extensions } = createMarkdownExtensionBundle({ mode: "live" });

    // Cursor outside table -> rendered as a single block widget replacing the table range
    const outsideState = EditorState.create({
      doc,
      selection: { anchor: doc.length },
      extensions,
    });
    ensureSyntaxTree(outsideState, doc.length, 500);
    const outsideDecos = buildTableDecorations(outsideState, "live");
    const outsideRanges: [number, number][] = [];
    outsideDecos.between(0, doc.length, (from, to) => {
      outsideRanges.push([from, to]);
    });
    expect(outsideRanges).toEqual([[0, tableRaw.length]]);

    // Interactive table stays rendered in live mode until explicitly flipped to raw Markdown
    const rawState = outsideState.update({
      effects: setRawTableRangeEffect.of({ from: 0, to: tableRaw.length }),
      selection: { anchor: 5 },
    }).state;
    const rawDecos = buildTableDecorations(rawState, "live");
    const rawRanges: [number, number][] = [];
    rawDecos.between(0, doc.length, (from, to) => {
      rawRanges.push([from, to]);
    });
    expect(rawRanges).toEqual([]);

    // Moving cursor back outside restores interactive table rendering
    const restoredState = rawState.update({ selection: { anchor: doc.length } }).state;
    expect(buildTableDecorations(restoredState, "live").size).toBe(1);

    // Source mode never replaces table; reading mode always replaces table
    expect(buildTableDecorations(outsideState, "source").size).toBe(0);
    expect(buildTableDecorations(rawState, "reading").size).toBe(1);
  });

  it("parses and decorates callout blocks with variant classes and header widget", () => {
    expect(parseCalloutHeader("> [!NOTE] Custom Title")).toEqual({
      kind: "note",
      defaultLabel: "Note",
      markerEnd: 10,
      hasCustomTitle: true,
    });
    expect(parseCalloutHeader("> [!WARNING]")).toEqual({
      kind: "warning",
      defaultLabel: "Warning",
      markerEnd: 12,
      hasCustomTitle: false,
    });
    expect(parseCalloutHeader("> [!TIP] Pro hint")).toMatchObject({
      kind: "tip",
      hasCustomTitle: true,
    });
    expect(parseCalloutHeader("> [!DANGER] Watch out")).toMatchObject({
      kind: "danger",
      hasCustomTitle: true,
    });
    expect(parseCalloutHeader("> regular blockquote")).toBeNull();

    const doc = "> [!WARNING] Heads up\n> Body **bold**\n\nAfter";
    const { extensions } = createMarkdownExtensionBundle({ mode: "live" });
    const state = EditorState.create({
      doc,
      selection: { anchor: doc.length },
      extensions,
    });
    ensureSyntaxTree(state, doc.length, 500);

    const decos = buildMarkdownDecorationsFromState(
      state,
      [{ from: 0, to: doc.length }],
      "live",
    );

    const lineClasses = new Map<number, string>();
    const replacedRanges: [number, number][] = [];
    decos.between(0, doc.length, (from, to, value) => {
      if (from === to) {
        const cls = (value.spec as { class?: string }).class;
        if (cls) {
          lineClasses.set(from, cls);
        }
      } else {
        replacedRanges.push([from, to]);
      }
    });

    expect(lineClasses.get(0)).toContain("cm-lp-callout-warning");
    expect(lineClasses.get(0)).toContain("cm-lp-callout-first");
    const bodyLineOffset = doc.indexOf("> Body");
    expect(lineClasses.get(bodyLineOffset)).toContain("cm-lp-callout-warning");
    expect(lineClasses.get(bodyLineOffset)).toContain("cm-lp-callout-last");
    // `> [!WARNING] ` (0..13) is replaced with the callout icon badge
    expect(replacedRanges).toContainEqual([0, 13]);
    // Body `> ` marker is hidden too
    expect(replacedRanges).toContainEqual([bodyLineOffset, bodyLineOffset + 2]);
  });

  it("styles only genuine inline links and leaves bare [text] unstyled", () => {
    const doc = "Plain [note] and real [docs](https://example.com)";
    const { extensions } = createMarkdownExtensionBundle({ mode: "live" });
    const state = EditorState.create({
      doc,
      selection: { anchor: 0 },
      extensions,
    });
    ensureSyntaxTree(state, doc.length, 500);

    const decos = buildMarkdownDecorationsFromState(
      state,
      [{ from: 0, to: doc.length }],
      "live",
    );

    const linkRanges: [number, number][] = [];
    decos.between(0, doc.length, (from, to, value) => {
      if ((value.spec as { class?: string }).class === "cm-lp-link") {
        linkRanges.push([from, to]);
      }
    });

    const labelStart = doc.indexOf("docs");
    const urlStart = doc.indexOf("https://example.com");
    expect(linkRanges).toEqual([
      [labelStart, labelStart + 4],
      [urlStart, urlStart + "https://example.com".length],
    ]);
  });

  it("exits callouts cleanly on Enter and prevents lazy-continuation bleed after Backspace", () => {
    const lazyDoc = "> [!DANGER] Dikkat\n> Kirmizi kutu.\nNormal metin";
    const { extensions } = createMarkdownExtensionBundle({ mode: "live" });
    const lazyState = EditorState.create({
      doc: lazyDoc,
      selection: { anchor: lazyDoc.length },
      extensions,
    });
    ensureSyntaxTree(lazyState, lazyDoc.length, 500);

    // Non-`>` line below a callout must NOT be styled as part of the callout card
    const decos = buildMarkdownDecorationsFromState(
      lazyState,
      [{ from: 0, to: lazyDoc.length }],
      "live",
    );
    const lineClasses = new Map<number, string>();
    decos.between(0, lazyDoc.length, (from, to, value) => {
      if (from === to) {
        const cls = (value.spec as { class?: string }).class;
        if (cls) {
          lineClasses.set(from, cls);
        }
      }
    });
    const bodyOffset = lazyDoc.indexOf("> Kirmizi");
    const normalOffset = lazyDoc.indexOf("Normal metin");
    expect(lineClasses.get(bodyOffset)).toContain("cm-lp-callout-last");
    expect(lineClasses.get(normalOffset)).toBeUndefined();

    // Pressing Enter after `Normal metin` inserts a plain newline, not `> `
    let afterLazyEnter: EditorState | null = null;
    const ranLazy = handleBlockquoteEnter({
      state: lazyState,
      dispatch: (tr) => {
        afterLazyEnter = tr.state;
      },
    });
    expect(ranLazy).toBe(true);
    expect(afterLazyEnter!.doc.toString()).toBe(`${lazyDoc}\n`);

    // Pressing Enter on an empty `> ` line exits the callout with a blank line
    const emptyQuoteDoc = "> [!DANGER] Dikkat\n> Kirmizi kutu.\n> ";
    const emptyQuoteState = EditorState.create({
      doc: emptyQuoteDoc,
      selection: { anchor: emptyQuoteDoc.length },
      extensions,
    });
    ensureSyntaxTree(emptyQuoteState, emptyQuoteDoc.length, 500);
    let afterExitEnter: EditorState | null = null;
    const ranExit = handleBlockquoteEnter({
      state: emptyQuoteState,
      dispatch: (tr) => {
        afterExitEnter = tr.state;
      },
    });
    expect(ranExit).toBe(true);
    expect(afterExitEnter!.doc.toString()).toBe(
      "> [!DANGER] Dikkat\n> Kirmizi kutu.\n\n",
    );
  });

  it("collapses YAML frontmatter into a summary bar and renders superscript footnotes", () => {
    const doc = "---\ntest: false\n---\n\nKelime[^1] metin.\n\n[^1]: Dipnot aciklamasi.";
    const { extensions } = createMarkdownExtensionBundle({ mode: "live" });
    const state = EditorState.create({
      doc,
      selection: { anchor: doc.length },
      extensions,
    });
    ensureSyntaxTree(state, doc.length, 500);

    // Frontmatter collapses to a single block widget when cursor is outside
    const fmDecos = buildFrontmatterDecorations(state, "live");
    const fmRanges: [number, number][] = [];
    fmDecos.between(0, doc.length, (from, to) => {
      fmRanges.push([from, to]);
    });
    expect(fmRanges).toEqual([[0, 19]]);

    // Frontmatter stays collapsed even when cursor moves into it unless explicitly clicked
    const insideFm = state.update({ selection: { anchor: 6 } }).state;
    const stillCollapsed = buildFrontmatterDecorations(insideFm, "live", false);
    const collapsedRanges: [number, number][] = [];
    stillCollapsed.between(0, doc.length, (from, to) => {
      collapsedRanges.push([from, to]);
    });
    expect(collapsedRanges).toEqual([[0, 19]]);

    // Explicit click effect expands frontmatter for editing
    const clickedFm = state.update({
      effects: setFrontmatterExpandedEffect.of(true),
      selection: { anchor: 6 },
    }).state;
    const expandedDecos = buildFrontmatterDecorations(clickedFm, "live", true);
    const expandedRanges: [number, number][] = [];
    expandedDecos.between(0, doc.length, (from, to) => {
      expandedRanges.push([from, to]);
    });
    expect(expandedRanges).toEqual([]);

    // Inline `[^1]` renders `1` as superscript and hides `[^` + `]`
    const decos = buildMarkdownDecorationsFromState(
      state,
      [{ from: 0, to: doc.length }],
      "live",
    );
    const markClasses: [number, number, string][] = [];
    const hiddenRanges: [number, number][] = [];
    decos.between(0, doc.length, (from, to, value) => {
      const spec = value.spec as { class?: string; widget?: unknown };
      if (from < to && spec.class) {
        markClasses.push([from, to, spec.class]);
      } else if (from < to && !spec.widget) {
        hiddenRanges.push([from, to]);
      }
    });

    const refStart = doc.indexOf("[^1]");
    expect(hiddenRanges).toContainEqual([refStart, refStart + 2]);
    expect(markClasses).toContainEqual([
      refStart + 2,
      refStart + 3,
      "cm-lp-footnote-ref",
    ]);
    expect(hiddenRanges).toContainEqual([refStart + 3, refStart + 4]);
  });

  it("evicts oldest closed EditorStates beyond the LRU cap while keeping mounted views", () => {
    const bus = new EventBus<InktineEvents>();
    const store = new EditorSessionStore(bus, { maxClosedStates: 2 });
    const bundle = createMarkdownExtensionBundle({ mode: "live" });

    // Create 3 closed states -> oldest ("a.md") is evicted, "b.md" and "c.md" remain
    store.getOrCreateState("a.md", "A", bundle.extensions);
    store.getOrCreateState("b.md", "B", bundle.extensions);
    store.getOrCreateState("c.md", "C", bundle.extensions);

    expect(store.getState("a.md")).toBeUndefined();
    expect(store.getState("b.md")).toBeDefined();
    expect(store.getState("c.md")).toBeDefined();

    // Touch "b.md" so "c.md" becomes the oldest closed entry, then add "d.md"
    store.getOrCreateState("b.md", "B", bundle.extensions);
    store.getOrCreateState("d.md", "D", bundle.extensions);

    expect(store.getState("c.md")).toBeUndefined();
    expect(store.getState("b.md")).toBeDefined();
    expect(store.getState("d.md")).toBeDefined();
  });
});
