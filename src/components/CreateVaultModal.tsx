import { useEffect, useRef, useState } from "react";
import { formatError } from "../lib/errors";
import { useEscapeKey } from "../lib/useEscapeKey";
import { CloseIcon } from "./Icons";

interface CreateVaultModalProps {
  open: boolean;
  onCreateVault: (vaultName: string) => Promise<boolean>;
  onClose: () => void;
}

export function CreateVaultModal({
  open,
  onCreateVault,
  onClose,
}: CreateVaultModalProps) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEscapeKey(open && !submitting, onClose);

  useEffect(() => {
    if (!open) {
      return;
    }
    setName("");
    setError(null);
    setSubmitting(false);
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  if (!open) {
    return null;
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Enter a name for the new vault.");
      return;
    }
    if (/[\\/:*?"<>|]/.test(trimmed) || trimmed === "." || trimmed === "..") {
      setError("Vault name contains invalid folder characters.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const created = await onCreateVault(trimmed);
      if (created) {
        onClose();
      }
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Create New Vault"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div className="modal-card modal-card-confirm">
        <div className="modal-header">
          <div className="modal-header-text">
            <h2 className="modal-title">Create New Vault</h2>
            <p className="modal-subtitle">
              Choose a name, then pick the folder where it will be created.
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close"
            disabled={submitting}
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </div>

        <form className="modal-form" onSubmit={handleSubmit}>
          <label className="modal-field">
            <span className="modal-field-label">Vault name</span>
            <input
              ref={inputRef}
              type="text"
              className="modal-text-input"
              value={name}
              placeholder="e.g. Personal Notes"
              maxLength={120}
              disabled={submitting}
              onChange={(e) => {
                setName(e.target.value);
                if (error) {
                  setError(null);
                }
              }}
            />
          </label>

          {error && (
            <div className="modal-field-error" role="alert">
              {error}
            </div>
          )}

          <div className="modal-footer-actions">
            <button
              type="button"
              className="btn"
              disabled={submitting}
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting || !name.trim()}
            >
              {submitting ? "Choosing location..." : "Choose Location & Create"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
