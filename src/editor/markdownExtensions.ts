import { defaultKeymap, history, indentWithTab } from "@codemirror/commands";
import {
  markdown,
  markdownKeymap,
  markdownLanguage,
} from "@codemirror/lang-markdown";
import { indentUnit, syntaxTree } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import {
  Annotation,
  Compartment,
  EditorSelection,
  EditorState,
  type Extension,
  type StateCommand,
} from "@codemirror/state";
import {
  drawSelection,
  dropCursor,
  EditorView,
  keymap,
  placeholder,
} from "@codemirror/view";
import {
  DEFAULT_EDITOR_SETTINGS,
  sanitizeEditorSettings,
} from "../core/editorSettings";
import type { EditorSettings } from "../types/vault";
import {
  scriptionEditorTheme,
  scriptionSyntaxHighlighting,
} from "./codemirrorTheme";
import type { InlineImagePreviewOptions } from "./imageWidget";
import { createSearchHighlightExtension } from "./inNoteSearch";
import { createMarkdownModeExtension, type EditorMode } from "./livePreview";
import { createTypingHelpersExtension } from "./typingHelpers";

/**
 * Marks transactions applied programmatically (external disk sync or unified
 * undo/redo playback) so the update listener does not echo them back into
 * `UnifiedUndoManager` as fresh user edits.
 */
export const externalSyncAnnotation = Annotation.define<boolean>();

const QUOTE_LINE_PREFIX_RE = /^[ \t]*>/;
const EMPTY_QUOTE_LINE_RE = /^[ \t]*>[ \t]*$/;
const LIST_LINE_PREFIX_RE = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/;

/**
 * Intercepts Enter in two blockquote/callout situations before `markdownKeymap`:
 * 1. Pressing Enter on an empty `> ` line below a quoted line inserts a blank
 *    separator line so the cursor exits the callout cleanly in CommonMark.
 * 2. Pressing Enter on a non-`>` lazy-continuation line below a quote inserts a
 *    plain newline instead of re-inserting `> `.
 */
export const handleBlockquoteEnter: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly || state.selection.ranges.length !== 1) {
    return false;
  }
  const main = state.selection.main;
  if (!main.empty) {
    return false;
  }
  const line = state.doc.lineAt(main.from);

  if (EMPTY_QUOTE_LINE_RE.test(line.text) && main.from === line.to) {
    const prevLine = line.number > 1 ? state.doc.line(line.number - 1) : null;
    if (prevLine && QUOTE_LINE_PREFIX_RE.test(prevLine.text)) {
      dispatch(
        state.update({
          changes: { from: line.from, to: line.to, insert: "\n" },
          selection: EditorSelection.cursor(line.from + 1),
          scrollIntoView: true,
          userEvent: "input.enter",
        }),
      );
      return true;
    }
    return false;
  }

  if (
    !QUOTE_LINE_PREFIX_RE.test(line.text) &&
    !LIST_LINE_PREFIX_RE.test(line.text)
  ) {
    let cur = syntaxTree(state).resolveInner(main.from, -1);
    while (true) {
      if (cur.name === "Blockquote") {
        dispatch(
          state.update({
            changes: { from: main.from, to: main.to, insert: "\n" },
            selection: EditorSelection.cursor(main.from + 1),
            scrollIntoView: true,
            userEvent: "input.enter",
          }),
        );
        return true;
      }
      if (!cur.parent) {
        break;
      }
      cur = cur.parent;
    }
  }

  return false;
};

export interface MarkdownExtensionBundle {
  extensions: Extension[];
  readOnlyCompartment: Compartment;
  modeCompartment: Compartment;
  configCompartment: Compartment;
}

export function createEditorBehaviorExtensions(
  editorSettings: EditorSettings,
): Extension[] {
  const clean = sanitizeEditorSettings(editorSettings);
  return [
    indentUnit.of(" ".repeat(clean.tabSize)),
    EditorState.tabSize.of(clean.tabSize),
    createTypingHelpersExtension({
      autoPairBrackets: clean.autoPairBrackets,
      wrapSelection: clean.wrapSelection,
    }),
  ];
}

export function createMarkdownExtensionBundle(options: {
  readOnly?: boolean;
  mode?: EditorMode;
  editorSettings?: EditorSettings;
  imagePreview?: InlineImagePreviewOptions;
  extraExtensions?: Extension[];
} = {}): MarkdownExtensionBundle {
  const readOnlyCompartment = new Compartment();
  const modeCompartment = new Compartment();
  const configCompartment = new Compartment();
  const mode: EditorMode = options.mode ?? "live";
  const isReadOnly = (options.readOnly ?? false) || mode === "reading";
  const settings = options.editorSettings ?? DEFAULT_EDITOR_SETTINGS;

  const extensions: Extension[] = [
    history({ minDepth: 100, newGroupDelay: 500 }),
    drawSelection(),
    dropCursor(),
    EditorView.lineWrapping,
    placeholder("Start writing..."),
    markdown({
      base: markdownLanguage,
      codeLanguages: languages,
    }),
    // `handleBlockquoteEnter` runs before `markdownKeymap` so exiting a callout
    // or typing below it after Backspace never drags text back into `> `.
    // `markdownKeymap` then continues lists (`- `, `1. `, `- [ ] `) and quotes.
    // Undo/redo keybindings are routed globally through `UnifiedUndoManager`.
    keymap.of([
      { key: "Enter", run: handleBlockquoteEnter },
      ...markdownKeymap,
      ...defaultKeymap,
      indentWithTab,
    ]),
    scriptionEditorTheme,
    scriptionSyntaxHighlighting,
    createSearchHighlightExtension(),
    configCompartment.of(createEditorBehaviorExtensions(settings)),
    modeCompartment.of(createMarkdownModeExtension(mode, options.imagePreview)),
    readOnlyCompartment.of([
      EditorState.readOnly.of(isReadOnly),
      EditorView.editable.of(!isReadOnly),
    ]),
    ...(options.extraExtensions ?? []),
  ];

  return {
    extensions,
    readOnlyCompartment,
    modeCompartment,
    configCompartment,
  };
}
