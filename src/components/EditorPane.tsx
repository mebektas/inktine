import { undoDepth } from "@codemirror/commands";
import { EditorState, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  formatShortcutTokens,
  type CommandRegistry,
} from "../core/commandRegistry";
import type { EditorSessionStore } from "../core/editorSessionStore";
import type { UnifiedUndoManager } from "../core/unifiedUndoManager";
import {
  applyInlineFormat,
  applyInternalLink,
  applyLinkFormat,
  clampRange,
  clearFormatting,
  inspectParagraphState,
  insertCalloutTemplate,
  insertCodeBlock,
  insertFootnote,
  insertHorizontalRule,
  insertMathBlock,
  insertTableTemplate,
  setHeadingLevel,
  toggleListLine,
  toggleQuoteLine,
  type HeadingLevel,
  type ParagraphState,
} from "../editor/formatting";
import {
  classifyLinkTarget,
  extractLinkSpanAtPos,
  type ResolvedLinkTarget,
} from "../editor/linkNavigation";
import {
  createMarkdownModeExtension,
  type EditorMode,
} from "../editor/livePreview";
import {
  createEditorBehaviorExtensions,
  createMarkdownExtensionBundle,
  externalSyncAnnotation,
  type MarkdownExtensionBundle,
} from "../editor/markdownExtensions";
import { isMacOS } from "../lib/platform";
import {
  baseNameFromRelativePath,
  composeRenamedNoteFileName,
  splitNoteTitleAndExtension,
} from "../lib/relativePath";
import type { SplitDirection } from "../core/layoutTree";
import type { DocumentState, EditorSettings } from "../types/vault";
import { ContextMenu, type ContextMenuEntry } from "./ContextMenu";
import {
  BoldIcon,
  BookmarkIcon,
  BookOpenIcon,
  CalloutIcon,
  ClearFormatIcon,
  CommentIcon,
  CopyIcon,
  CutIcon,
  EditIcon,
  ExternalLinkIcon,
  FolderIcon,
  FootnoteIcon,
  FormatIcon,
  HeadingIcon,
  HighlightIcon,
  HorizontalRuleIcon,
  ItalicIcon,
  LinkIcon,
  ListBulletIcon,
  ListOrderedIcon,
  ListTaskIcon,
  MathIcon,
  MoreVerticalIcon,
  ParagraphIcon,
  PasteIcon,
  PlusSquareIcon,
  QuoteIcon,
  RevealFileIcon,
  SelectAllIcon,
  SourceCodeIcon,
  SplitHorizontalIcon,
  SplitVerticalIcon,
  StrikethroughIcon,
  TableIcon,
  TextCursorIcon,
  TrashIcon,
} from "./Icons";

interface EditorPaneProps {
  doc: DocumentState;
  editorSettings: EditorSettings;
  editorSessionStore: EditorSessionStore;
  commandRegistry: CommandRegistry;
  undoManager: UnifiedUndoManager;
  onChangeContent: (relativePath: string, nextContent: string) => void;
  onRenameNote: (
    relativePath: string,
    newFileName: string,
  ) => Promise<string | null>;
  onOpenLink: (target: ResolvedLinkTarget) => void;
  isBookmarked: boolean;
  onToggleBookmark: (relativePath: string) => void;
  onSplitNote: (relativePath: string, direction: SplitDirection) => void;
  onDuplicateNote: (relativePath: string) => void;
  onRevealInExplorer: (relativePath: string) => void;
  onRevealInFileManager: (relativePath: string) => void;
  onGetFullPath: (relativePath: string) => Promise<string>;
  onStartRenameInExplorer: (relativePath: string) => void;
  onTrashNote: (relativePath: string) => void;
  onReloadFromDisk: (relativePath: string) => void;
  onKeepMine: (relativePath: string) => void;
  onCloseExternallyDeleted: (relativePath: string) => void;
}

interface EditorContextMenuState {
  x: number;
  y: number;
  from: number;
  to: number;
  paragraph: ParagraphState;
}

function eventTargetToElement(target: EventTarget | null): Element | null {
  if (target instanceof Element) {
    return target;
  }
  if (target instanceof Node) {
    return target.parentElement;
  }
  return null;
}

function resolveEditorLinkAtPointer(
  event: MouseEvent,
  view: EditorView,
  relativePath: string,
): { target: ResolvedLinkTarget; pos: number; from: number; to: number } | null {
  const targetEl = eventTargetToElement(event.target);
  if (!targetEl?.closest(".cm-lp-link")) {
    return null;
  }
  const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
  if (pos === null) {
    return null;
  }
  const span = extractLinkSpanAtPos(view.state, pos);
  if (!span) {
    return null;
  }
  const target = classifyLinkTarget(span.target, relativePath);
  if (!target) {
    return null;
  }
  return { target, pos, from: span.from, to: span.to };
}

async function copyTextWithFallback(text: string): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall back to execCommand inside WebKitGTK when clipboard API rejects.
    }
  }
  const helper = document.createElement("textarea");
  helper.value = text;
  helper.className = "sr-only";
  document.body.appendChild(helper);
  helper.select();
  document.execCommand("copy");
  document.body.removeChild(helper);
}

export function EditorPane({
  doc,
  editorSettings,
  editorSessionStore,
  commandRegistry,
  undoManager,
  onChangeContent,
  onRenameNote,
  onOpenLink,
  isBookmarked,
  onToggleBookmark,
  onSplitNote,
  onDuplicateNote,
  onRevealInExplorer,
  onRevealInFileManager,
  onGetFullPath,
  onStartRenameInExplorer,
  onTrashNote,
  onReloadFromDisk,
  onKeepMine,
  onCloseExternallyDeleted,
}: EditorPaneProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const bundleRef = useRef<MarkdownExtensionBundle | null>(null);
  const committingTitleRef = useRef(false);
  const appliedConfigRef = useRef<{
    relativePath: string;
    mode: EditorMode;
    loadFailed: boolean;
  } | null>(null);
  const appliedBehaviorRef = useRef<{
    relativePath: string;
    tabSize: number;
    autoPairBrackets: boolean;
    wrapSelection: boolean;
  } | null>(null);

  const onChangeContentRef = useRef(onChangeContent);
  onChangeContentRef.current = onChangeContent;
  const onOpenLinkRef = useRef(onOpenLink);
  onOpenLinkRef.current = onOpenLink;
  const docContentRef = useRef(doc.content);
  docContentRef.current = doc.content;
  const loadFailedRef = useRef(doc.loadFailed);
  loadFailedRef.current = doc.loadFailed;
  const editorSettingsRef = useRef(editorSettings);
  editorSettingsRef.current = editorSettings;

  const [editorMode, setEditorModeState] = useState<EditorMode>(() =>
    editorSessionStore.getMode(doc.relativePath),
  );
  const editorModeRef = useRef<EditorMode>(editorMode);
  editorModeRef.current = editorMode;
  const [titleDraft, setTitleDraft] = useState<string>(
    () => splitNoteTitleAndExtension(doc.relativePath).title,
  );
  const [titleError, setTitleError] = useState<string | null>(null);
  const [menuState, setMenuState] = useState<EditorContextMenuState | null>(null);
  const [moreMenuPos, setMoreMenuPos] = useState<{ x: number; y: number } | null>(
    null,
  );
  const pendingLinkClickRef = useRef<{
    target: ResolvedLinkTarget;
    x: number;
    y: number;
  } | null>(null);

  const setEditorMode = useCallback(
    (nextMode: EditorMode) => {
      editorSessionStore.setMode(doc.relativePath, nextMode);
      setEditorModeState(nextMode);
    },
    [doc.relativePath, editorSessionStore],
  );

  useEffect(() => {
    setMenuState(null);
    setMoreMenuPos(null);
    setTitleError(null);
    setTitleDraft(splitNoteTitleAndExtension(doc.relativePath).title);
    setEditorModeState(editorSessionStore.getMode(doc.relativePath));
  }, [doc.relativePath, editorSessionStore]);

  const commitInlineTitle = useCallback(
    async (focusEditorAfter: boolean) => {
      if (committingTitleRef.current) {
        return;
      }
      const currentTitle = splitNoteTitleAndExtension(doc.relativePath).title;
      const trimmed = titleDraft.trim();
      if (!trimmed || trimmed === currentTitle) {
        setTitleDraft(currentTitle);
        setTitleError(null);
        if (focusEditorAfter) {
          viewRef.current?.focus();
        }
        return;
      }

      const nextFileName = composeRenamedNoteFileName(
        doc.relativePath,
        titleDraft,
      );
      if (!nextFileName) {
        setTitleDraft(currentTitle);
        setTitleError("Name cannot be empty or contain '/' or '\\'.");
        return;
      }

      committingTitleRef.current = true;
      try {
        const error = await onRenameNote(doc.relativePath, nextFileName);
        if (error) {
          setTitleDraft(currentTitle);
          setTitleError(error);
          return;
        }
        setTitleError(null);
        if (focusEditorAfter) {
          requestAnimationFrame(() => {
            viewRef.current?.focus();
          });
        }
      } finally {
        committingTitleRef.current = false;
      }
    },
    [doc.relativePath, onRenameNote, titleDraft],
  );

  useEffect(() => {
    if (doc.isLoading) {
      return;
    }
    const host = hostRef.current;
    if (!host) {
      return;
    }

    const relativePath = doc.relativePath;
    const noteLabel = baseNameFromRelativePath(relativePath);
    const initialMode = editorSessionStore.getMode(relativePath);
    const initialLoadFailed = loadFailedRef.current;

    const updateListener = EditorView.updateListener.of((update) => {
      const isExternal =
        editorSessionStore.isReplaying(relativePath) ||
        update.transactions.some((tr) => tr.annotation(externalSyncAnnotation));

      editorSessionStore.saveViewState(
        relativePath,
        update.view,
        update.state,
        isExternal,
      );

      if (!update.docChanged || isExternal) {
        return;
      }

      const nextContent = update.state.doc.toString();
      onChangeContentRef.current(relativePath, nextContent);

      const prevDepth = undoDepth(update.startState);
      const nextDepth = undoDepth(update.state);
      if (nextDepth > prevDepth) {
        undoManager.pushExternalStep({
          scope: "vault",
          label: `Edit ${noteLabel}`,
          revealResourcePath: relativePath,
          undo: () => {
            editorSessionStore.undoDocument(relativePath, (path, content) => {
              onChangeContentRef.current(path, content);
            });
          },
          redo: () => {
            editorSessionStore.redoDocument(relativePath, (path, content) => {
              onChangeContentRef.current(path, content);
            });
          },
        });
      }
    });

    const linkDomHandlers = EditorView.domEventHandlers({
      mousedown: (event, view) => {
        pendingLinkClickRef.current = null;
        if (event.button !== 0 || editorModeRef.current === "reading") {
          return false;
        }
        const hit = resolveEditorLinkAtPointer(event, view, relativePath);
        if (!hit) {
          return false;
        }

        // Ctrl/Cmd+Click enters link editing right at the clicked position.
        if (event.ctrlKey || event.metaKey) {
          event.preventDefault();
          view.dispatch({
            selection: { anchor: hit.pos },
            scrollIntoView: true,
          });
          view.focus();
          return true;
        }

        // If cursor is already inside this link, allow normal clicking to edit it.
        const sel = view.state.selection.main;
        if (view.hasFocus && sel.from <= hit.to && sel.to >= hit.from) {
          return false;
        }

        // Plain click on a collapsed/unfocused link opens it without expanding syntax.
        event.preventDefault();
        pendingLinkClickRef.current = {
          target: hit.target,
          x: event.clientX,
          y: event.clientY,
        };
        return true;
      },
      click: (event, view) => {
        if (event.button !== 0) {
          return false;
        }
        if (editorModeRef.current === "reading") {
          const domSelection = window.getSelection();
          if (domSelection && !domSelection.isCollapsed) {
            return false;
          }
          const hit = resolveEditorLinkAtPointer(event, view, relativePath);
          if (!hit) {
            return false;
          }
          event.preventDefault();
          onOpenLinkRef.current(hit.target);
          return true;
        }

        const pending = pendingLinkClickRef.current;
        pendingLinkClickRef.current = null;
        if (!pending || event.ctrlKey || event.metaKey) {
          return false;
        }
        if (
          Math.abs(event.clientX - pending.x) > 5 ||
          Math.abs(event.clientY - pending.y) > 5
        ) {
          return false;
        }
        event.preventDefault();
        onOpenLinkRef.current(pending.target);
        return true;
      },
    });

    const initialSettings = editorSettingsRef.current;
    const bundle = createMarkdownExtensionBundle({
      readOnly: initialLoadFailed,
      mode: initialMode,
      editorSettings: initialSettings,
      extraExtensions: [
        updateListener,
        linkDomHandlers,
        EditorView.contentAttributes.of({
          "aria-label": `Editor for ${relativePath}`,
          spellcheck: "false",
          "data-cm-editor": "true",
        }),
      ],
    });
    bundleRef.current = bundle;
    appliedConfigRef.current = {
      relativePath,
      mode: initialMode,
      loadFailed: initialLoadFailed,
    };
    appliedBehaviorRef.current = {
      relativePath,
      tabSize: initialSettings.tabSize,
      autoPairBrackets: initialSettings.autoPairBrackets,
      wrapSelection: initialSettings.wrapSelection,
    };

    const initialState = editorSessionStore.getOrCreateState(
      relativePath,
      docContentRef.current,
      bundle.extensions,
    );

    const view = new EditorView({
      state: initialState,
      parent: host,
    });
    viewRef.current = view;
    const unregisterView = editorSessionStore.registerView(relativePath, view);

    return () => {
      pendingLinkClickRef.current = null;
      unregisterView();
      editorSessionStore.saveViewState(relativePath, view, view.state, false);
      view.destroy();
      if (viewRef.current === view) {
        viewRef.current = null;
      }
      if (bundleRef.current === bundle) {
        bundleRef.current = null;
      }
      if (appliedConfigRef.current?.relativePath === relativePath) {
        appliedConfigRef.current = null;
      }
      if (appliedBehaviorRef.current?.relativePath === relativePath) {
        appliedBehaviorRef.current = null;
      }
    };
  }, [doc.relativePath, doc.isLoading, editorSessionStore, undoManager]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || doc.isLoading) {
      return;
    }
    if (view.state.doc.toString() === doc.content) {
      return;
    }
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: doc.content },
      annotations: [
        Transaction.addToHistory.of(false),
        externalSyncAnnotation.of(true),
      ],
    });
  }, [doc.content, doc.isLoading, doc.relativePath]);

  useEffect(() => {
    const view = viewRef.current;
    const bundle = bundleRef.current;
    if (!view || !bundle) {
      return;
    }
    const prev = appliedConfigRef.current;
    if (
      prev &&
      prev.relativePath === doc.relativePath &&
      prev.mode === editorMode &&
      prev.loadFailed === doc.loadFailed
    ) {
      return;
    }
    appliedConfigRef.current = {
      relativePath: doc.relativePath,
      mode: editorMode,
      loadFailed: doc.loadFailed,
    };
    const isReadOnly = doc.loadFailed || editorMode === "reading";
    view.dispatch({
      effects: [
        bundle.modeCompartment.reconfigure(
          createMarkdownModeExtension(editorMode),
        ),
        bundle.readOnlyCompartment.reconfigure([
          EditorState.readOnly.of(isReadOnly),
          EditorView.editable.of(!isReadOnly),
        ]),
      ],
    });
  }, [doc.loadFailed, doc.relativePath, editorMode]);

  useEffect(() => {
    const view = viewRef.current;
    const bundle = bundleRef.current;
    if (!view || !bundle) {
      return;
    }
    const prev = appliedBehaviorRef.current;
    if (
      prev &&
      prev.relativePath === doc.relativePath &&
      prev.tabSize === editorSettings.tabSize &&
      prev.autoPairBrackets === editorSettings.autoPairBrackets &&
      prev.wrapSelection === editorSettings.wrapSelection
    ) {
      return;
    }
    appliedBehaviorRef.current = {
      relativePath: doc.relativePath,
      tabSize: editorSettings.tabSize,
      autoPairBrackets: editorSettings.autoPairBrackets,
      wrapSelection: editorSettings.wrapSelection,
    };
    view.dispatch({
      effects: bundle.configCompartment.reconfigure(
        createEditorBehaviorExtensions(editorSettings),
      ),
    });
  }, [
    doc.relativePath,
    editorSettings,
    editorSettings.tabSize,
    editorSettings.autoPairBrackets,
    editorSettings.wrapSelection,
  ]);

  const closeMenu = useCallback(() => setMenuState(null), []);

  const handleCut = useCallback(
    async (from: number, to: number) => {
      const view = viewRef.current;
      if (
        !view ||
        doc.loadFailed ||
        editorModeRef.current === "reading" ||
        to <= from
      ) {
        return;
      }
      const range = clampRange(from, to, view.state.doc.length);
      if (range.to <= range.from) {
        return;
      }
      await copyTextWithFallback(view.state.sliceDoc(range.from, range.to));
      if (viewRef.current !== view) {
        return;
      }
      const liveRange = clampRange(range.from, range.to, view.state.doc.length);
      view.dispatch({
        changes: { from: liveRange.from, to: liveRange.to, insert: "" },
        selection: { anchor: liveRange.from },
        userEvent: "delete.cut",
      });
      view.focus();
    },
    [doc.loadFailed],
  );

  const handleCopy = useCallback(async (from: number, to: number) => {
    const view = viewRef.current;
    if (!view || to <= from) {
      return;
    }
    const range = clampRange(from, to, view.state.doc.length);
    if (range.to <= range.from) {
      return;
    }
    await copyTextWithFallback(view.state.sliceDoc(range.from, range.to));
    if (viewRef.current === view) {
      view.focus();
    }
  }, []);

  const handlePaste = useCallback(
    async (from: number, to: number) => {
      const view = viewRef.current;
      if (!view || doc.loadFailed || editorModeRef.current === "reading") {
        return;
      }
      if (typeof navigator !== "undefined" && navigator.clipboard?.readText) {
        try {
          const clipText = await navigator.clipboard.readText();
          if (viewRef.current !== view) {
            return;
          }
          const liveRange = clampRange(from, to, view.state.doc.length);
          view.dispatch({
            changes: {
              from: liveRange.from,
              to: liveRange.to,
              insert: clipText,
            },
            selection: { anchor: liveRange.from + clipText.length },
            userEvent: "input.paste",
          });
          view.focus();
          return;
        } catch {
          // Fall back to execCommand when clipboard read permission is blocked.
        }
      }
      if (viewRef.current === view) {
        view.focus();
        document.execCommand("paste");
      }
    },
    [doc.loadFailed],
  );

  const handleSelectAll = useCallback(() => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    view.dispatch({
      selection: { anchor: 0, head: view.state.doc.length },
    });
    view.focus();
  }, []);

  const runEditableAction = useCallback(
    (action: (view: EditorView) => void) => {
      const view = viewRef.current;
      if (!view || doc.loadFailed || editorModeRef.current === "reading") {
        return;
      }
      action(view);
    },
    [doc.loadFailed],
  );

  const closeMoreMenu = useCallback(() => {
    setMoreMenuPos(null);
  }, []);

  if (doc.isLoading) {
    return (
      <div className="pane-host">
        <div className="editor-loading">Loading {doc.relativePath}...</div>
      </div>
    );
  }

  const isReadOnlyMode = doc.loadFailed || editorMode === "reading";
  const showError = doc.saveStatus === "error";
  const hasSelection = menuState !== null && menuState.to > menuState.from;

  let menuItems: ContextMenuEntry[] = [];
  if (menuState) {
    const mac = isMacOS();
    const modPrefix = mac ? "⌘" : "Ctrl+";
    const shortcutHint = (commandId: string): string | undefined => {
      const effective = commandRegistry.getShortcut(commandId);
      if (!effective) {
        return undefined;
      }
      const tokens = formatShortcutTokens(effective, mac);
      return tokens.length > 0 ? tokens.join(mac ? "" : "+") : undefined;
    };

    const range = { from: menuState.from, to: menuState.to };
    const { paragraph } = menuState;
    const headingLevels: HeadingLevel[] = [1, 2, 3, 4, 5, 6];

    menuItems = [
      {
        kind: "submenu",
        id: "menu-format",
        label: "Format",
        icon: FormatIcon,
        disabled: isReadOnlyMode,
        items: [
          {
            kind: "item",
            id: "format-bold",
            label: "Bold",
            icon: BoldIcon,
            shortcut: shortcutHint("editor.bold"),
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                applyInlineFormat(view, "bold", range),
              );
            },
          },
          {
            kind: "item",
            id: "format-italic",
            label: "Italic",
            icon: ItalicIcon,
            shortcut: shortcutHint("editor.italic"),
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                applyInlineFormat(view, "italic", range),
              );
            },
          },
          {
            kind: "item",
            id: "format-strikethrough",
            label: "Strikethrough",
            icon: StrikethroughIcon,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                applyInlineFormat(view, "strikethrough", range),
              );
            },
          },
          {
            kind: "item",
            id: "format-highlight",
            label: "Highlight",
            icon: HighlightIcon,
            shortcut: shortcutHint("editor.highlight"),
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                applyInlineFormat(view, "highlight", range),
              );
            },
          },
          {
            kind: "item",
            id: "format-code",
            label: "Inline Code",
            icon: SourceCodeIcon,
            shortcut: shortcutHint("editor.inlineCode"),
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                applyInlineFormat(view, "code", range),
              );
            },
          },
          {
            kind: "item",
            id: "format-math",
            label: "Math",
            icon: MathIcon,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                applyInlineFormat(view, "math", range),
              );
            },
          },
          {
            kind: "item",
            id: "format-comment",
            label: "Comment",
            icon: CommentIcon,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                applyInlineFormat(view, "comment", range),
              );
            },
          },
          { kind: "separator", id: "sep-clear-format" },
          {
            kind: "item",
            id: "format-clear",
            label: "Clear Formatting",
            icon: ClearFormatIcon,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) => clearFormatting(view, range));
            },
          },
        ],
      },
      {
        kind: "submenu",
        id: "menu-paragraph",
        label: "Paragraph",
        icon: ParagraphIcon,
        disabled: isReadOnlyMode,
        items: [
          {
            kind: "item",
            id: "para-bullet",
            label: "Bulleted List",
            icon: ListBulletIcon,
            checked: paragraph.listKind === "bullet",
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                toggleListLine(view, "bullet", range),
              );
            },
          },
          {
            kind: "item",
            id: "para-numbered",
            label: "Numbered List",
            icon: ListOrderedIcon,
            checked: paragraph.listKind === "numbered",
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                toggleListLine(view, "numbered", range),
              );
            },
          },
          {
            kind: "item",
            id: "para-task",
            label: "Task List",
            icon: ListTaskIcon,
            checked: paragraph.listKind === "task",
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) => toggleListLine(view, "task", range));
            },
          },
          { kind: "separator", id: "sep-headings" },
          ...headingLevels.map<ContextMenuEntry>((level) => ({
            kind: "item",
            id: `para-h${level}`,
            label: `Heading ${level}`,
            icon: HeadingIcon,
            checked: paragraph.headingLevel === level,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) => setHeadingLevel(view, level, range));
            },
          })),
          {
            kind: "item",
            id: "para-no-heading",
            label: "No Heading",
            icon: TextCursorIcon,
            checked: paragraph.headingLevel === 0,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) => setHeadingLevel(view, 0, range));
            },
          },
          { kind: "separator", id: "sep-quote" },
          {
            kind: "item",
            id: "para-quote",
            label: "Quote",
            icon: QuoteIcon,
            checked: paragraph.isQuote,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) => toggleQuoteLine(view, range));
            },
          },
        ],
      },
      {
        kind: "submenu",
        id: "menu-insert",
        label: "Insert",
        icon: PlusSquareIcon,
        disabled: isReadOnlyMode,
        items: [
          {
            kind: "item",
            id: "insert-footnote",
            label: "Footnote",
            icon: FootnoteIcon,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) => insertFootnote(view, menuState.to));
            },
          },
          {
            kind: "item",
            id: "insert-table",
            label: "Table",
            icon: TableIcon,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                insertTableTemplate(view, menuState.to),
              );
            },
          },
          {
            kind: "item",
            id: "insert-callout",
            label: "Callout",
            icon: CalloutIcon,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                insertCalloutTemplate(view, menuState.to),
              );
            },
          },
          {
            kind: "item",
            id: "insert-hr",
            label: "Horizontal Rule",
            icon: HorizontalRuleIcon,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) =>
                insertHorizontalRule(view, menuState.to),
              );
            },
          },
          {
            kind: "item",
            id: "insert-codeblock",
            label: "Code Block",
            icon: SourceCodeIcon,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) => insertCodeBlock(view, menuState.to));
            },
          },
          {
            kind: "item",
            id: "insert-mathblock",
            label: "Math Block",
            icon: MathIcon,
            disabled: isReadOnlyMode,
            onSelect: () => {
              runEditableAction((view) => insertMathBlock(view, menuState.to));
            },
          },
        ],
      },
      { kind: "separator", id: "sep-links" },
      {
        kind: "item",
        id: "add-internal-link",
        label: "Add Link",
        icon: LinkIcon,
        disabled: isReadOnlyMode,
        onSelect: () => {
          runEditableAction((view) => applyInternalLink(view, range));
        },
      },
      {
        kind: "item",
        id: "add-external-link",
        label: "Add External Link",
        icon: ExternalLinkIcon,
        shortcut: shortcutHint("editor.link"),
        disabled: isReadOnlyMode,
        onSelect: () => {
          runEditableAction((view) => applyLinkFormat(view, range));
        },
      },
      { kind: "separator", id: "sep-clipboard" },
      {
        kind: "item",
        id: "cut",
        label: "Cut",
        icon: CutIcon,
        shortcut: `${modPrefix}X`,
        disabled: !hasSelection || isReadOnlyMode,
        onSelect: () => {
          void handleCut(menuState.from, menuState.to);
        },
      },
      {
        kind: "item",
        id: "copy",
        label: "Copy",
        icon: CopyIcon,
        shortcut: `${modPrefix}C`,
        disabled: !hasSelection,
        onSelect: () => {
          void handleCopy(menuState.from, menuState.to);
        },
      },
      {
        kind: "item",
        id: "paste",
        label: "Paste",
        icon: PasteIcon,
        shortcut: `${modPrefix}V`,
        disabled: isReadOnlyMode,
        onSelect: () => {
          void handlePaste(menuState.from, menuState.to);
        },
      },
      { kind: "separator", id: "sep-select" },
      {
        kind: "item",
        id: "select-all",
        label: "Select All",
        icon: SelectAllIcon,
        shortcut: `${modPrefix}A`,
        disabled: doc.content.length === 0,
        onSelect: handleSelectAll,
      },
    ];
  }

  const moreMenuItems: ContextMenuEntry[] = moreMenuPos
    ? [
        {
          kind: "item",
          id: "note-rename",
          label: "Rename Note",
          icon: EditIcon,
          onSelect: () => onStartRenameInExplorer(doc.relativePath),
        },
        {
          kind: "item",
          id: "note-bookmark",
          label: isBookmarked ? "Remove Bookmark" : "Bookmark Note",
          icon: BookmarkIcon,
          onSelect: () => onToggleBookmark(doc.relativePath),
        },
        { kind: "separator", id: "more-sep-split" },
        {
          kind: "item",
          id: "note-split-right",
          label: "Split Right",
          icon: SplitHorizontalIcon,
          onSelect: () => onSplitNote(doc.relativePath, "horizontal"),
        },
        {
          kind: "item",
          id: "note-split-down",
          label: "Split Down",
          icon: SplitVerticalIcon,
          onSelect: () => onSplitNote(doc.relativePath, "vertical"),
        },
        { kind: "separator", id: "more-sep-file" },
        {
          kind: "item",
          id: "note-duplicate",
          label: "Duplicate Note",
          icon: CopyIcon,
          onSelect: () => onDuplicateNote(doc.relativePath),
        },
        {
          kind: "item",
          id: "note-copy-path",
          label: "Copy Relative Path",
          icon: LinkIcon,
          onSelect: () => {
            void copyTextWithFallback(doc.relativePath);
          },
        },
        {
          kind: "item",
          id: "note-copy-full-path",
          label: "Copy Full Path",
          icon: CopyIcon,
          onSelect: () => {
            void onGetFullPath(doc.relativePath)
              .then((fullPath) => copyTextWithFallback(fullPath))
              .catch(() => copyTextWithFallback(doc.relativePath));
          },
        },
        {
          kind: "item",
          id: "note-reveal-explorer",
          label: "Reveal in Explorer",
          icon: FolderIcon,
          onSelect: () => onRevealInExplorer(doc.relativePath),
        },
        {
          kind: "item",
          id: "note-reveal-os",
          label: "Reveal in File Manager",
          icon: RevealFileIcon,
          onSelect: () => onRevealInFileManager(doc.relativePath),
        },
        { kind: "separator", id: "more-sep-danger" },
        {
          kind: "item",
          id: "note-delete",
          label: "Delete Note",
          icon: TrashIcon,
          danger: true,
          onSelect: () => onTrashNote(doc.relativePath),
        },
      ]
    : [];

  return (
    <div className="pane-host">
      <div className="editor-floating-controls">
        {showError && (
          <span
            className="editor-error-badge"
            role="alert"
            title={doc.errorMessage ?? "Save error"}
          >
            {doc.errorMessage ?? "Save error"}
          </span>
        )}

        <div
          className="editor-mode-switch"
          role="group"
          aria-label="Editor mode"
        >
          <button
            type="button"
            className={`editor-mode-btn${editorMode === "live" ? " is-active" : ""}`}
            aria-pressed={editorMode === "live"}
            aria-label="Live Preview"
            onClick={() => setEditorMode("live")}
            title="Live Preview"
          >
            <TextCursorIcon />
          </button>
          <button
            type="button"
            className={`editor-mode-btn${editorMode === "source" ? " is-active" : ""}`}
            aria-pressed={editorMode === "source"}
            aria-label="Source Mode"
            onClick={() => setEditorMode("source")}
            title="Source Mode"
          >
            <SourceCodeIcon />
          </button>
          <button
            type="button"
            className={`editor-mode-btn${editorMode === "reading" ? " is-active" : ""}`}
            aria-pressed={editorMode === "reading"}
            aria-label="Reading Mode"
            onClick={() => setEditorMode("reading")}
            title="Reading Mode"
          >
            <BookOpenIcon />
          </button>
        </div>

        <button
          type="button"
          className={`editor-more-btn${moreMenuPos ? " is-active" : ""}`}
          aria-label="More options"
          aria-haspopup="menu"
          aria-expanded={moreMenuPos !== null}
          title="More options"
          onClick={(e) => {
            e.stopPropagation();
            if (moreMenuPos) {
              setMoreMenuPos(null);
              return;
            }
            setMenuState(null);
            const rect = e.currentTarget.getBoundingClientRect();
            setMoreMenuPos({
              x: Math.max(8, rect.right - 220),
              y: rect.bottom + 4,
            });
          }}
        >
          <MoreVerticalIcon />
        </button>
      </div>

      {doc.externalConflict === "modified" && (
        <div className="editor-conflict-bar" role="alert">
          <span className="editor-conflict-text">
            File changed on disk. Autosave is paused.
          </span>
          <div className="editor-conflict-actions">
            <button
              type="button"
              className="btn btn-xs"
              onClick={() => onReloadFromDisk(doc.relativePath)}
            >
              Reload from Disk
            </button>
            <button
              type="button"
              className="btn btn-xs btn-primary"
              onClick={() => onKeepMine(doc.relativePath)}
            >
              Keep Mine
            </button>
          </div>
        </div>
      )}

      {doc.externalConflict === "deleted" && (
        <div className="editor-conflict-bar is-deleted" role="alert">
          <span className="editor-conflict-text">
            File was removed on disk. Autosave is paused.
          </span>
          <div className="editor-conflict-actions">
            <button
              type="button"
              className="btn btn-xs"
              onClick={() => onCloseExternallyDeleted(doc.relativePath)}
            >
              Close Tab
            </button>
            <button
              type="button"
              className="btn btn-xs btn-primary"
              onClick={() => onKeepMine(doc.relativePath)}
            >
              Keep Mine
            </button>
          </div>
        </div>
      )}

      {editorSettings.showInlineTitle && (
        <div className="editor-inline-title-wrap">
          <input
            type="text"
            className="editor-inline-title"
            value={titleDraft}
            readOnly={isReadOnlyMode}
            aria-label="Note title"
            placeholder="Untitled"
            spellCheck={false}
            onChange={(e) => {
              setTitleDraft(e.target.value);
              if (titleError) {
                setTitleError(null);
              }
            }}
            onBlur={() => {
              if (!isReadOnlyMode) {
                void commitInlineTitle(false);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (!isReadOnlyMode) {
                  void commitInlineTitle(true);
                } else {
                  viewRef.current?.focus();
                }
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setTitleDraft(
                  splitNoteTitleAndExtension(doc.relativePath).title,
                );
                setTitleError(null);
                viewRef.current?.focus();
                return;
              }
              if (e.key === "ArrowDown") {
                e.preventDefault();
                if (!isReadOnlyMode) {
                  void commitInlineTitle(true);
                } else {
                  viewRef.current?.focus();
                }
              }
            }}
          />
          {titleError && (
            <div className="editor-title-error" role="alert">
              {titleError}
            </div>
          )}
        </div>
      )}

      <div
        ref={hostRef}
        className={`editor-cm-host${editorSettings.showInlineTitle ? "" : " is-no-inline-title"}`}
        onClick={(e) => {
          if (e.button !== 0 || e.ctrlKey || e.metaKey) {
            return;
          }
          const targetEl = eventTargetToElement(e.target);
          const tableLink = targetEl?.closest<HTMLElement>("[data-link-href]");
          const rawHref = tableLink?.dataset.linkHref;
          if (!rawHref) {
            return;
          }
          if (editorMode === "reading") {
            const domSelection = window.getSelection();
            if (domSelection && !domSelection.isCollapsed) {
              return;
            }
          }
          const resolved = classifyLinkTarget(rawHref, doc.relativePath);
          if (!resolved) {
            return;
          }
          e.preventDefault();
          onOpenLink(resolved);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const view = viewRef.current;
          const mainSel = view?.state.selection.main;
          const from = mainSel?.from ?? 0;
          const to = mainSel?.to ?? 0;
          const paragraph: ParagraphState = view
            ? inspectParagraphState(view.state, from)
            : { listKind: null, headingLevel: 0, isQuote: false };
          setMenuState({
            x: e.clientX,
            y: e.clientY,
            from,
            to,
            paragraph,
          });
        }}
      />

      <ContextMenu
        menu={
          menuState
            ? {
                x: menuState.x,
                y: menuState.y,
                label: "Editor actions",
                items: menuItems,
              }
            : null
        }
        onClose={closeMenu}
      />

      <ContextMenu
        menu={
          moreMenuPos
            ? {
                x: moreMenuPos.x,
                y: moreMenuPos.y,
                label: "Note options",
                items: moreMenuItems,
              }
            : null
        }
        onClose={closeMoreMenu}
      />
    </div>
  );
}
