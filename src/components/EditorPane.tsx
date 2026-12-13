import { undoDepth } from "@codemirror/commands";
import { EditorState, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useCallback, useEffect, useRef, useState } from "react";
import type { EditorSessionStore } from "../core/editorSessionStore";
import type { UnifiedUndoManager } from "../core/unifiedUndoManager";
import {
  createMarkdownModeExtension,
  type EditorMode,
} from "../editor/livePreview";
import {
  createMarkdownExtensionBundle,
  externalSyncAnnotation,
  type MarkdownExtensionBundle,
} from "../editor/markdownExtensions";
import {
  baseNameFromRelativePath,
  composeRenamedNoteFileName,
  splitNoteTitleAndExtension,
} from "../lib/relativePath";
import type { DocumentState } from "../types/vault";
import { ContextMenu, type ContextMenuEntry } from "./ContextMenu";
import { BookOpenIcon, SourceCodeIcon, TextCursorIcon } from "./Icons";

interface EditorPaneProps {
  doc: DocumentState;
  editorSessionStore: EditorSessionStore;
  undoManager: UnifiedUndoManager;
  onChangeContent: (relativePath: string, nextContent: string) => void;
  onRenameNote: (
    relativePath: string,
    newFileName: string,
  ) => Promise<string | null>;
  onReloadFromDisk: (relativePath: string) => void;
  onKeepMine: (relativePath: string) => void;
  onCloseExternallyDeleted: (relativePath: string) => void;
}

interface EditorContextMenuState {
  x: number;
  y: number;
  from: number;
  to: number;
}

function clampRange(
  from: number,
  to: number,
  maxLength: number,
): { from: number; to: number } {
  const safeFrom = Math.max(0, Math.min(from, maxLength));
  const safeTo = Math.max(safeFrom, Math.min(to, maxLength));
  return { from: safeFrom, to: safeTo };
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
  editorSessionStore,
  undoManager,
  onChangeContent,
  onRenameNote,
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

  const onChangeContentRef = useRef(onChangeContent);
  onChangeContentRef.current = onChangeContent;
  const docContentRef = useRef(doc.content);
  docContentRef.current = doc.content;
  const loadFailedRef = useRef(doc.loadFailed);
  loadFailedRef.current = doc.loadFailed;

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

  const setEditorMode = useCallback(
    (nextMode: EditorMode) => {
      editorSessionStore.setMode(doc.relativePath, nextMode);
      setEditorModeState(nextMode);
    },
    [doc.relativePath, editorSessionStore],
  );

  useEffect(() => {
    setMenuState(null);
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

    const bundle = createMarkdownExtensionBundle({
      readOnly: initialLoadFailed,
      mode: initialMode,
      extraExtensions: [
        updateListener,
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

  const menuItems: ContextMenuEntry[] = menuState
    ? [
        {
          kind: "item",
          id: "cut",
          label: "Cut",
          disabled: !hasSelection || isReadOnlyMode,
          onSelect: () => {
            void handleCut(menuState.from, menuState.to);
          },
        },
        {
          kind: "item",
          id: "copy",
          label: "Copy",
          disabled: !hasSelection,
          onSelect: () => {
            void handleCopy(menuState.from, menuState.to);
          },
        },
        {
          kind: "item",
          id: "paste",
          label: "Paste",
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
          disabled: doc.content.length === 0,
          onSelect: handleSelectAll,
        },
      ]
    : [];

  return (
    <div className="pane-host">
      <div className="editor-header">
        <span className="editor-breadcrumb" title={doc.relativePath}>
          {doc.relativePath}
        </span>

        <div className="editor-header-right">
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
        </div>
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
              setTitleDraft(splitNoteTitleAndExtension(doc.relativePath).title);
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

      <div
        ref={hostRef}
        className="editor-cm-host"
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const view = viewRef.current;
          const mainSel = view?.state.selection.main;
          setMenuState({
            x: e.clientX,
            y: e.clientY,
            from: mainSel?.from ?? 0,
            to: mainSel?.to ?? 0,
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
    </div>
  );
}
