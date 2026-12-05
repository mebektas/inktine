import type { DocumentState } from "../types/vault";

interface EditorPaneProps {
  doc: DocumentState;
  onChangeContent: (relativePath: string, nextContent: string) => void;
}

export function EditorPane({ doc, onChangeContent }: EditorPaneProps) {
  if (doc.isLoading) {
    return (
      <div className="pane-host">
        <div className="editor-loading">Loading {doc.relativePath}...</div>
      </div>
    );
  }

  const showError = doc.saveStatus === "error";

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

      <textarea
        key={doc.relativePath}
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
