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
  DEFAULT_EDITOR_SETTINGS,
  sanitizeEditorSettings,
} from "../core/editorSettings";
import type { EditorSettings } from "../types/vault";
import {
  vaultnEditorTheme,
  vaultnSyntaxHighlighting,
} from "./codemirrorTheme";
import { createMarkdownModeExtension, type EditorMode } from "./livePreview";
import { createTypingHelpersExtension } from "./typingHelpers";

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
    // `markdownKeymap` runs before `defaultKeymap` so Enter continues lists
    // (`- `, `1. `, `- [ ] `) and Backspace cleanly exits empty list items.
    // Undo/redo keybindings are routed globally through `UnifiedUndoManager`.
    keymap.of([...markdownKeymap, ...defaultKeymap, indentWithTab]),
    vaultnEditorTheme,
    vaultnSyntaxHighlighting,
    configCompartment.of(createEditorBehaviorExtensions(settings)),
    modeCompartment.of(createMarkdownModeExtension(mode)),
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
