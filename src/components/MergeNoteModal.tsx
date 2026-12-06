import { useEffect, useMemo, useRef, useState } from "react";
import { baseNameFromRelativePath, parentRelativePath } from "../lib/relativePath";
import type { TreeNode } from "../types/vault";
import { CloseIcon, FileIcon } from "./Icons";

interface MergeNoteModalProps {
  sourcePath: string | null;
  candidates: TreeNode[];
  onConfirm: (sourcePath: string, targetPath: string) => void;
  onClose: () => void;
}

export function MergeNoteModal({
  sourcePath,
  candidates,
  onConfirm,
  onClose,
}: MergeNoteModalProps) {
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const filtered = useMemo(() => {
    if (!sourcePath) {
      return [];
    }
    const needle = query.trim().toLowerCase();
    return candidates.filter((node) => {
      if (node.relativePath === sourcePath) {
        return false;
      }
      if (!needle) {
        return true;
      }
      return (
        node.name.toLowerCase().includes(needle) ||
        node.relativePath.toLowerCase().includes(needle)
      );
    });
  }, [candidates, query, sourcePath]);

  useEffect(() => {
    if (!sourcePath) {
      return;
    }
    setQuery("");
    setSelectedIndex(0);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }, [sourcePath]);

  useEffect(() => {
    setSelectedIndex((prev) => {
      if (filtered.length === 0) {
        return 0;
      }
      return Math.min(prev, filtered.length - 1);
    });
  }, [filtered.length]);

  useEffect(() => {
    if (!sourcePath) {
      return;
    }
    const activeItem = listRef.current?.querySelector<HTMLElement>(
      '[aria-selected="true"]',
    );
    activeItem?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, sourcePath]);

  useEffect(() => {
    if (!sourcePath) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose, sourcePath]);

  if (!sourcePath) {
    return null;
  }

  const sourceName = baseNameFromRelativePath(sourcePath);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelectedIndex((prev) =>
        filtered.length === 0 ? 0 : (prev + 1) % filtered.length,
      );
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelectedIndex((prev) =>
        filtered.length === 0
          ? 0
          : (prev - 1 + filtered.length) % filtered.length,
      );
    } else if (event.key === "Enter" && filtered[selectedIndex]) {
      event.preventDefault();
      onConfirm(sourcePath, filtered[selectedIndex].relativePath);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="merge-note-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="modal-card modal-card-picker">
        <div className="modal-header">
          <div className="modal-header-text">
            <h2 id="merge-note-title" className="modal-title">
              Merge &ldquo;{sourceName}&rdquo; into note
            </h2>
            <p className="modal-subtitle">
              Appends source content to the selected note and moves the source note to trash.
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close merge picker"
          >
            <CloseIcon />
          </button>
        </div>

        <div className="modal-search-wrap">
          <input
            ref={inputRef}
            type="text"
            className="modal-search-input"
            value={query}
            placeholder="Filter destination notes..."
            aria-label="Filter destination notes"
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleKeyDown}
          />
        </div>

        <div
          ref={listRef}
          className="modal-picker-list"
          role="listbox"
          aria-label="Destination notes"
        >
          {filtered.length === 0 ? (
            <div className="modal-picker-empty">
              {candidates.length <= 1
                ? "No other notes available in this vault."
                : "No matching notes found."}
            </div>
          ) : (
            filtered.map((node, idx) => {
              const parent = parentRelativePath(node.relativePath);
              const isSelected = idx === selectedIndex;
              return (
                <button
                  key={node.relativePath}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`modal-picker-item${isSelected ? " is-selected" : ""}`}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => onConfirm(sourcePath, node.relativePath)}
                >
                  <FileIcon className="modal-picker-icon" />
                  <span className="modal-picker-item-name">{node.name}</span>
                  {parent && (
                    <span className="modal-picker-item-path">{parent}</span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
