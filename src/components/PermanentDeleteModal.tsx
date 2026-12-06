import { useEffect, useRef } from "react";
import { baseNameFromRelativePath } from "../lib/relativePath";

export interface PermanentDeleteRequest {
  relativePath: string;
  errorMessage: string;
}

interface PermanentDeleteModalProps {
  request: PermanentDeleteRequest | null;
  onConfirm: (relativePath: string) => void;
  onCancel: () => void;
}

export function PermanentDeleteModal({
  request,
  onConfirm,
  onCancel,
}: PermanentDeleteModalProps) {
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!request) {
      return;
    }
    requestAnimationFrame(() => {
      cancelBtnRef.current?.focus();
    });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onCancel, request]);

  if (!request) {
    return null;
  }

  const name = baseNameFromRelativePath(request.relativePath);

  return (
    <div
      className="modal-backdrop"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="perm-delete-title"
      aria-describedby="perm-delete-desc"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onCancel();
        }
      }}
    >
      <div className="modal-card modal-card-confirm">
        <div className="modal-header">
          <div className="modal-header-text">
            <h2 id="perm-delete-title" className="modal-title">
              Move to Trash Failed
            </h2>
            <p id="perm-delete-desc" className="modal-subtitle">
              Could not move &ldquo;{name}&rdquo; to the system trash. Permanently delete it instead? This action cannot be undone.
            </p>
          </div>
        </div>

        <div className="modal-error-detail" role="status">
          {request.errorMessage}
        </div>

        <div className="modal-actions">
          <button
            ref={cancelBtnRef}
            type="button"
            className="btn"
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => onConfirm(request.relativePath)}
          >
            Delete Permanently
          </button>
        </div>
      </div>
    </div>
  );
}
