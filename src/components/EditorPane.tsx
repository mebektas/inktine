import type { DocumentState, SaveStatus } from "../types/vault";

interface EditorPaneProps {
  doc: DocumentState;
  onChangeContent: (relativePath: string, nextContent: string) => void;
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
      return "Error";
  }
}

export function EditorPane({ doc, onChangeContent }: EditorPaneProps) {
  const statusClass =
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
          {doc.errorMessage && (
            <span className="editor-header-error" role="alert">
              {doc.errorMessage}
            </span>
          )}
          <span
            className={`editor-save-indicator ${statusClass}`}
            title={doc.errorMessage ?? formatSaveStatus(doc.saveStatus)}
          >
            <span className={`status-dot ${statusClass}`} />
            <span>{formatSaveStatus(doc.saveStatus)}</span>
          </span>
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
