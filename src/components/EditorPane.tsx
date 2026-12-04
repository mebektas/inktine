import { modKeyLabel } from "../lib/platform";
import type { DocumentState, SaveStatus } from "../types/vault";

interface EditorPaneProps {
  doc: DocumentState;
  onChangeContent: (relativePath: string, nextContent: string) => void;
  onSaveNow: (relativePath: string) => void;
}

function formatSaveStatus(status: SaveStatus): string {
  switch (status) {
    case "saved":
      return "Saved";
    case "dirty":
      return "Unsaved";
    case "saving":
      return "Saving...";
    case "error":
      return "Save Error";
  }
}

export function EditorPane({
  doc,
  onChangeContent,
  onSaveNow,
}: EditorPaneProps) {
  const mod = modKeyLabel();
  const dotClass =
    doc.saveStatus === "saved"
      ? "is-saved"
      : doc.saveStatus === "error"
        ? "is-error"
        : "is-dirty";

  if (doc.isLoading) {
    return (
      <div className="pane-host">
        <div className="editor-loading">Loading {doc.relativePath}...</div>
      </div>
    );
  }

  return (
    <div className="pane-host">
      <div className="editor-header">
        <span className="editor-breadcrumb" title={doc.relativePath}>
          {doc.relativePath}
        </span>

        <div className="editor-header-status">
          {doc.errorMessage ? (
            <span className="editor-header-error" role="alert">
              {doc.errorMessage}
            </span>
          ) : (
            <>
              {doc.saveStatus === "dirty" && (
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={() => onSaveNow(doc.relativePath)}
                  title={`Save (${mod}+S)`}
                >
                  Save
                </button>
              )}
              <span className="editor-save-indicator">
                <span className={`status-dot ${dotClass}`} />
                <span>{formatSaveStatus(doc.saveStatus)}</span>
              </span>
            </>
          )}
        </div>
      </div>

      <textarea
        className="editor-textarea"
        value={doc.content}
        disabled={doc.loadFailed}
        onChange={(e) => onChangeContent(doc.relativePath, e.target.value)}
        placeholder="Start writing..."
        spellCheck={false}
        aria-label={`Editor for ${doc.relativePath}`}
      />
    </div>
  );
}
