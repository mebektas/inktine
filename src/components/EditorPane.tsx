import { useCallback, useEffect, useRef, useState } from "react";
import type { DocumentState } from "../types/vault";
import { ContextMenu, type ContextMenuEntry } from "./ContextMenu";

interface EditorPaneProps {
  doc: DocumentState;
  onChangeContent: (relativePath: string, nextContent: string) => void;
  onReloadFromDisk: (relativePath: string) => void;
  onKeepMine: (relativePath: string) => void;
  onCloseExternallyDeleted: (relativePath: string) => void;
}

interface EditorContextMenuState {
  x: number;
  y: number;
  start: number;
  end: number;
}

async function copyTextWithFallback(
  text: string,
  textarea: HTMLTextAreaElement,
  start: number,
  end: number,
): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall back to execCommand inside WebKitGTK when clipboard API rejects.
    }
  }
  textarea.focus();
  textarea.setSelectionRange(start, end);
  document.execCommand("copy");
}

export function EditorPane({
  doc,
  onChangeContent,
  onReloadFromDisk,
  onKeepMine,
  onCloseExternallyDeleted,
}: EditorPaneProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const nativeUndoDepthRef = useRef(0);
  const nativeRedoDepthRef = useRef(0);
  const [menuState, setMenuState] = useState<EditorContextMenuState | null>(null);

  const syncNativeHistoryAttrs = useCallback(() => {
    const el = textareaRef.current;
    if (!el) {
      return;
    }
    el.dataset.nativeUndoDepth = String(nativeUndoDepthRef.current);
    el.dataset.nativeRedoDepth = String(nativeRedoDepthRef.current);
  }, []);

  useEffect(() => {
    setMenuState(null);
    nativeUndoDepthRef.current = 0;
    nativeRedoDepthRef.current = 0;
    syncNativeHistoryAttrs();
  }, [doc.relativePath, syncNativeHistoryAttrs]);

  const closeMenu = useCallback(() => setMenuState(null), []);

  const handleCut = useCallback(
    async (start: number, end: number) => {
      const textarea = textareaRef.current;
      if (!textarea || doc.loadFailed || end <= start) {
        return;
      }
      const selected = textarea.value.slice(start, end);
      await copyTextWithFallback(selected, textarea, start, end);
      if (textareaRef.current !== textarea) {
        return;
      }
      const liveValue = textarea.value;
      const clampedStart = Math.min(start, liveValue.length);
      const clampedEnd = Math.min(end, liveValue.length);
      const nextContent =
        liveValue.slice(0, clampedStart) + liveValue.slice(clampedEnd);
      onChangeContent(doc.relativePath, nextContent);
      requestAnimationFrame(() => {
        if (textareaRef.current === textarea) {
          textarea.focus();
          textarea.setSelectionRange(clampedStart, clampedStart);
        }
      });
    },
    [doc.loadFailed, doc.relativePath, onChangeContent],
  );

  const handleCopy = useCallback(async (start: number, end: number) => {
    const textarea = textareaRef.current;
    if (!textarea || end <= start) {
      return;
    }
    const selected = textarea.value.slice(start, end);
    await copyTextWithFallback(selected, textarea, start, end);
    if (textareaRef.current === textarea) {
      textarea.focus();
      textarea.setSelectionRange(start, end);
    }
  }, []);

  const handlePaste = useCallback(
    async (start: number, end: number) => {
      const textarea = textareaRef.current;
      if (!textarea || doc.loadFailed) {
        return;
      }
      if (typeof navigator !== "undefined" && navigator.clipboard?.readText) {
        try {
          const clipText = await navigator.clipboard.readText();
          if (textareaRef.current !== textarea) {
            return;
          }
          const liveValue = textarea.value;
          const clampedStart = Math.min(start, liveValue.length);
          const clampedEnd = Math.min(end, liveValue.length);
          const nextContent =
            liveValue.slice(0, clampedStart) +
            clipText +
            liveValue.slice(clampedEnd);
          const nextCaret = clampedStart + clipText.length;
          onChangeContent(doc.relativePath, nextContent);
          requestAnimationFrame(() => {
            if (textareaRef.current === textarea) {
              textarea.focus();
              textarea.setSelectionRange(nextCaret, nextCaret);
            }
          });
          return;
        } catch {
          // Fall back to execCommand when clipboard read permission is blocked.
        }
      }
      if (textareaRef.current === textarea) {
        textarea.focus();
        textarea.setSelectionRange(start, end);
        document.execCommand("paste");
      }
    },
    [doc.loadFailed, doc.relativePath, onChangeContent],
  );

  const handleSelectAll = useCallback(() => {
    const textarea = textareaRef.current;
    if (!textarea) {
      return;
    }
    textarea.focus();
    textarea.select();
  }, []);

  if (doc.isLoading) {
    return (
      <div className="pane-host">
        <div className="editor-loading">Loading {doc.relativePath}...</div>
      </div>
    );
  }

  const showError = doc.saveStatus === "error";
  const hasSelection = menuState !== null && menuState.end > menuState.start;

  const menuItems: ContextMenuEntry[] = menuState
    ? [
        {
          kind: "item",
          id: "cut",
          label: "Cut",
          disabled: !hasSelection || doc.loadFailed,
          onSelect: () => {
            void handleCut(menuState.start, menuState.end);
          },
        },
        {
          kind: "item",
          id: "copy",
          label: "Copy",
          disabled: !hasSelection,
          onSelect: () => {
            void handleCopy(menuState.start, menuState.end);
          },
        },
        {
          kind: "item",
          id: "paste",
          label: "Paste",
          disabled: doc.loadFailed,
          onSelect: () => {
            void handlePaste(menuState.start, menuState.end);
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

        {showError && (
          <span
            className="editor-error-badge"
            role="alert"
            title={doc.errorMessage ?? "Save error"}
          >
            {doc.errorMessage ?? "Save error"}
          </span>
        )}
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

      <textarea
        ref={textareaRef}
        key={doc.relativePath}
        className="editor-textarea"
        data-native-undo-depth="0"
        data-native-redo-depth="0"
        value={doc.content}
        disabled={doc.loadFailed}
        onChange={(e) => {
          const nativeEvt = e.nativeEvent as InputEvent | Event;
          const inputType = "inputType" in nativeEvt ? nativeEvt.inputType : "";
          if (inputType === "historyUndo") {
            nativeUndoDepthRef.current = Math.max(0, nativeUndoDepthRef.current - 1);
            nativeRedoDepthRef.current += 1;
          } else if (inputType === "historyRedo") {
            nativeRedoDepthRef.current = Math.max(0, nativeRedoDepthRef.current - 1);
            nativeUndoDepthRef.current += 1;
          } else {
            nativeUndoDepthRef.current += 1;
            nativeRedoDepthRef.current = 0;
          }
          syncNativeHistoryAttrs();
          onChangeContent(doc.relativePath, e.target.value);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const el = e.currentTarget;
          setMenuState({
            x: e.clientX,
            y: e.clientY,
            start: el.selectionStart ?? 0,
            end: el.selectionEnd ?? 0,
          });
        }}
        placeholder="Start writing..."
        spellCheck={false}
        aria-label={`Editor for ${doc.relativePath}`}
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
