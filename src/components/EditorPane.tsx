import { modKeyLabel } from "../lib/platform";
import type { DocumentState } from "../types/vault";

interface EditorPaneProps {
  doc: DocumentState;
  onChangeContent: (relativePath: string, nextContent: string) => void;
  onSaveNow: (relativePath: string) => void;
}

export function EditorPane({
  doc,
  onChangeContent,
  onSaveNow,
}: EditorPaneProps) {
  const mod = modKeyLabel();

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

        {doc.errorMessage ? (
          <span role="alert">{doc.errorMessage}</span>
        ) : (
          doc.saveStatus === "dirty" && (
            <button
              type="button"
              className="btn btn-xs"
              onClick={() => onSaveNow(doc.relativePath)}
              title={`Save (${mod}+S)`}
            >
              Save
            </button>
          )
        )}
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
