import { CloseIcon } from "./Icons";

interface RightPanelProps {
  onClose: () => void;
}

export function RightPanel({ onClose }: RightPanelProps) {
  return (
    <aside className="right-panel" aria-label="Inspector Panel">
      <div className="right-panel-header">
        <span>Inspector</span>
        <button
          type="button"
          className="icon-btn"
          onClick={onClose}
          title="Close Right Panel"
          aria-label="Close Right Panel"
        >
          <CloseIcon />
        </button>
      </div>
      <div className="right-panel-body">
        Reserved for upcoming phases (outline, backlinks, and context tools).
      </div>
    </aside>
  );
}
