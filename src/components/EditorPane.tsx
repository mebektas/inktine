import { modKeyLabel } from "../lib/platform";
import type { MarkdownTab } from "../types/vault";

interface EditorPaneProps {
  tab: MarkdownTab;
  onChangeContent: (tabId: string, nextContent: string) => void;
  onSaveNow: (tabId: string) => void;
}

export function EditorPane({
  tab,
  onChangeContent,
  onSaveNow,
}: EditorPaneProps) {
  const mod = modKeyLabel();

  if (tab.isLoading) {
    return (
      <div className="pane-host">
        <div className="editor-loading">Loading {tab.relativePath}...</div>
      </div>
    );
  }

  return (
    <div className="pane-host">
      <div className="editor-header">
        <span className="editor-breadcrumb" title={tab.relativePath}>
          {tab.relativePath}
        </span>

        {tab.errorMessage ? (
          <span role="alert">{tab.errorMessage}</span>
        ) : (
          tab.saveStatus === "dirty" && (
            <button
              type="button"
              className="btn btn-xs"
              onClick={() => onSaveNow(tab.id)}
              title={`Save (${mod}+S)`}
            >
              Save
            </button>
          )
        )}
      </div>

      <textarea
        className="editor-textarea"
        value={tab.content}
        onChange={(e) => onChangeContent(tab.id, e.target.value)}
        placeholder="Start writing..."
        spellCheck={false}
        aria-label={`Editor for ${tab.relativePath}`}
      />
    </div>
  );
}
