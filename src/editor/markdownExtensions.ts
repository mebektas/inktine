import { defaultKeymap, history, indentWithTab } from "@codemirror/commands";
import {
  markdown,
  markdownKeymap,
  markdownLanguage,
} from "@codemirror/lang-markdown";
import { indentUnit } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import {
  Annotation,
  Compartment,
  EditorState,
  type Extension,
} from "@codemirror/state";
import {
  drawSelection,
  dropCursor,
  EditorView,
  keymap,
  placeholder,
} from "@codemirror/view";
import {
  vaultnEditorTheme,
  vaultnSyntaxHighlighting,
} from "./codemirrorTheme";
import { createMarkdownModeExtension, type EditorMode } from "./livePreview";

/**
 * Marks transactions applied programmatically (external disk sync or unified
 * undo/redo playback) so the update listener does not echo them back into
 * `UnifiedUndoManager` as fresh user edits.
 */
export const externalSyncAnnotation = Annotation.define<boolean>();

export interface MarkdownExtensionBundle {
  extensions: Extension[];
  readOnlyCompartment: Compartment;
  modeCompartment: Compartment;
}

export function createMarkdownExtensionBundle(options: {
  readOnly?: boolean;
  mode?: EditorMode;
  extraExtensions?: Extension[];
} = {}): MarkdownExtensionBundle {
  const readOnlyCompartment = new Compartment();
  const modeCompartment = new Compartment();
  const mode: EditorMode = options.mode ?? "live";
  const isReadOnly = (options.readOnly ?? false) || mode === "reading";

  const extensions: Extension[] = [
    history({ minDepth: 100, newGroupDelay: 500 }),
    drawSelection(),
    dropCursor(),
    EditorView.lineWrapping,
    indentUnit.of("  "),
    EditorState.tabSize.of(2),
    placeholder("Start writing..."),
    markdown({
      base: markdownLanguage,
      codeLanguages: languages,
    }),
    // `markdownKeymap` runs before `defaultKeymap` so Enter continues lists
    // (`- `, `1. `, `- [ ] `) and Backspace cleanly exits empty list items.
    // Undo/redo keybindings are routed globally through `UnifiedUndoManager`.
    keymap.of([...markdownKeymap, ...defaultKeymap, indentWithTab]),
    vaultnEditorTheme,
    vaultnSyntaxHighlighting,
    modeCompartment.of(createMarkdownModeExtension(mode)),
    readOnlyCompartment.of([
      EditorState.readOnly.of(isReadOnly),
      EditorView.editable.of(!isReadOnly),
    ]),
    ...(options.extraExtensions ?? []),
  ];

  return { extensions, readOnlyCompartment, modeCompartment };
}
